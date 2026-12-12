import { DecimalPipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from '@openng/optimus-ui/button';
import { InputNumberModule } from '@openng/optimus-ui/inputnumber';
import { InputTextModule } from '@openng/optimus-ui/inputtext';
import { ProgressSpinnerModule } from '@openng/optimus-ui/progressspinner';
import { SelectModule } from '@openng/optimus-ui/select';
import { TabsModule } from '@openng/optimus-ui/tabs';
import { DayLog, MealItem, MealType, Sex, UserProfile } from './calorie-models';
import { SupabaseSync } from './supabase-sync';

type ProfileField = 'name' | 'age' | 'weightKg' | 'heightCm' | 'sex';
type NumberField = 'age' | 'weightKg' | 'heightCm' | 'steps';

interface MealDraft {
  name: string;
  calories: number | null;
}

@Component({
  imports: [ButtonModule, DecimalPipe, FormsModule, InputNumberModule, InputTextModule, ProgressSpinnerModule, SelectModule, TabsModule],
  selector: 'app-root',
  styleUrl: './app.css',
  templateUrl: './app.html',
})
export class App {
  protected readonly sync = inject(SupabaseSync);

  // ===== Login =====
  protected readonly authEmail = signal('');
  protected readonly authPassword = signal('');
  protected readonly authBusy = signal(false);
  protected readonly authError = signal('');

  protected readonly mealTypes: MealType[] = ['desayuno', 'colaciones', 'comida', 'cena'];

  protected readonly mealLabels: Record<MealType, string> = {
    desayuno: 'Desayuno',
    colaciones: 'Colaciones',
    comida: 'Comida',
    cena: 'Cena',
  };

  protected readonly sexOptions = [
    { label: 'Masculino', value: 'masculino' },
    { label: 'Femenino', value: 'femenino' },
  ];

  protected activeTab = 'resumen';
  protected readonly selectedMealType = signal<MealType>('desayuno');

  private readonly initialDate = App.dateKey(new Date());

  protected readonly users = signal<UserProfile[]>([]);

  protected readonly selectedUserId = signal('');
  protected readonly selectedDate = signal(this.initialDate);
  protected readonly newUserName = signal('');
  protected readonly newUserAge = signal<number | null>(null);
  protected readonly newUserWeight = signal<number | null>(null);
  protected readonly newUserHeight = signal<number | null>(null);
  protected readonly newUserSex = signal<Sex>('masculino');
  protected readonly showAddUser = signal(false);
  protected readonly showWeightHistory = signal(false);
  private readonly numberDrafts = signal<Partial<Record<NumberField, number | null>>>({});
  protected readonly mealDrafts = signal<Record<MealType, MealDraft>>(this.createEmptyDrafts());
  protected readonly cargando = signal(false);

  constructor() {
    void this.arrancar();
  }

  /** Verifica la sesión y trae los datos de la nube si hay usuario autenticado. */
  private async arrancar(): Promise<void> {
    await this.sync.init();
    if (this.sync.sesion()) {
      await this.cargarNube();
    }
  }

  /** Trae los perfiles de Supabase; la nube es la única fuente de datos. */
  private async cargarNube(): Promise<void> {
    this.cargando.set(true);
    try {
      const remotos = await this.sync.cargarTodo();
      this.users.set(remotos);
      this.selectedUserId.set(remotos[0]?.id ?? '');
      this.activeTab = remotos.length ? 'resumen' : 'perfil';
    } finally {
      this.cargando.set(false);
    }
  }

  // ===== Login =====
  protected async entrar(): Promise<void> {
    if (!this.authEmail().trim() || !this.authPassword()) return;
    this.authBusy.set(true);
    this.authError.set('');
    try {
      await this.sync.entrar(this.authEmail().trim(), this.authPassword());
      await this.cargarNube();
    } catch (e) {
      this.authError.set((e as Error).message);
    } finally {
      this.authBusy.set(false);
    }
  }

  protected async crearCuenta(): Promise<void> {
    if (!this.authEmail().trim() || !this.authPassword()) return;
    this.authBusy.set(true);
    this.authError.set('');
    try {
      await this.sync.crearCuenta(this.authEmail().trim(), this.authPassword());
      if (this.sync.sesion()) await this.cargarNube();
    } catch (e) {
      this.authError.set((e as Error).message);
    } finally {
      this.authBusy.set(false);
    }
  }

  protected async salir(): Promise<void> {
    await this.sync.salir();
    this.users.set([]);
    this.selectedUserId.set('');
    this.selectedDate.set(this.initialDate);
    this.activeTab = 'resumen';
    this.resetDrafts();
  }

  protected readonly activeUser = computed(
    () => this.users().find((user) => user.id === this.selectedUserId()) ?? this.users()[0],
  );

  protected readonly needsProfile = computed(() => this.sync.sesion() && !this.users().length);

  protected readonly userOptions = computed(() =>
    this.users().map((user) => ({
      label: user.name || 'Usuario sin nombre',
      value: user.id,
    })),
  );

  protected readonly currentLog = computed<DayLog>(() => {
    const user = this.activeUser();
    return user?.logs[this.selectedDate()] ?? this.createEmptyLog();
  });

  protected readonly dateLabel = computed(() => {
    const date = new Date(`${this.selectedDate()}T12:00:00`);
    return new Intl.DateTimeFormat('es-MX', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(date);
  });

  protected readonly bmi = computed(() => {
    const user = this.activeUser();
    const weightKg = this.weightForSelectedDate();
    if (!weightKg || !user?.heightCm) {
      return 0;
    }

    const heightInMeters = user.heightCm / 100;
    return weightKg / (heightInMeters * heightInMeters);
  });

  protected readonly bmiCategory = computed(() => {
    const value = this.bmi();
    if (!value) {
      return 'Completa tu perfil';
    }
    if (value < 18.5) {
      return 'Bajo peso';
    }
    if (value < 25) {
      return 'Peso saludable';
    }
    if (value < 30) {
      return 'Sobrepeso';
    }
    return 'Obesidad';
  });

  protected readonly basalCalories = computed(() => {
    const user = this.activeUser();
    const weightKg = this.weightForSelectedDate();
    if (!weightKg || !user?.heightCm || !user.age) {
      return 0;
    }

    const base = 10 * weightKg + 6.25 * user.heightCm - 5 * user.age;
    const adjustment = user.sex === 'masculino' ? 5 : -161;
    return Math.max(0, Math.round(base + adjustment));
  });

  protected readonly stepCalories = computed(() => {
    const weightKg = this.weightForSelectedDate();
    if (!weightKg) {
      return 0;
    }

    return Math.round(this.currentLog().steps * weightKg * 0.00055);
  });

  protected readonly stepsPercent = computed(() =>
    Math.min(100, Math.round((this.currentLog().steps / 10000) * 100)),
  );

  protected readonly totalConsumed = computed(() =>
    Object.values(this.currentLog().meals).reduce(
      (total, items) => total + items.reduce((mealTotal, item) => mealTotal + item.calories, 0),
      0,
    ),
  );

  protected readonly totalBurned = computed(() => this.basalCalories() + this.stepCalories());

  protected readonly calorieBalance = computed(() => this.totalBurned() - this.totalConsumed());

  protected readonly consumptionPercent = computed(() => {
    const burned = this.totalBurned();
    if (!burned) {
      return 0;
    }

    return Math.min(100, Math.round((this.totalConsumed() / burned) * 100));
  });

  protected readonly consumptionGradient = computed(() => {
    const percent = this.consumptionPercent();
    return `conic-gradient(#baf4d6 0 ${percent}%, rgba(255, 255, 255, 0.16) ${percent}% 100%)`;
  });

  protected readonly stepsGradient = computed(() => {
    const percent = this.stepsPercent();
    return `conic-gradient(#0e9f6e 0 ${percent}%, #dcebe2 ${percent}% 100%)`;
  });

  protected readonly weightEntries = computed(() =>
    Object.entries(this.activeUser()?.weightHistory ?? {})
      .filter(([, weightKg]) => weightKg > 0)
      .sort(([firstDate], [secondDate]) => firstDate.localeCompare(secondDate))
      .map(([date, weightKg]) => ({ date, weightKg })),
  );

  protected readonly firstWeightEntry = computed(() => this.weightEntries()[0] ?? null);

  protected readonly latestWeightEntry = computed(() => this.weightEntries().at(-1) ?? null);

  protected readonly recentWeightEntries = computed(() => this.weightEntries().slice(-4).reverse());

  protected readonly weightChange = computed(() => {
    const first = this.firstWeightEntry();
    const latest = this.latestWeightEntry();
    return first && latest ? latest.weightKg - first.weightKg : 0;
  });

  protected readonly weightChangeText = computed(() => {
    const change = this.weightChange();
    const amount = `${Math.abs(change).toFixed(1)} kg`;
    if (change < -0.05) {
      return `${amount} perdidos`;
    }
    if (change > 0.05) {
      return `${amount} ganados`;
    }
    return 'Sin cambio registrado';
  });

  protected readonly weightChangeClass = computed(() => {
    const change = this.weightChange();
    if (change < -0.05) {
      return 'loss';
    }
    if (change > 0.05) {
      return 'gain';
    }
    return 'neutral';
  });

  protected readonly weightForSelectedDate = computed(() => {
    const entries = this.weightEntries();
    if (!entries.length) {
      return this.activeUser()?.weightKg ?? 0;
    }

    let weightKg = entries[0].weightKg;
    for (const entry of entries) {
      if (entry.date > this.selectedDate()) {
        break;
      }
      weightKg = entry.weightKg;
    }

    return weightKg;
  });

  protected readonly balanceMessage = computed(() => {
    const balance = this.calorieBalance();
    if (balance > 0) {
      return 'Déficit calórico';
    }
    if (balance < 0) {
      return 'Superávit calórico';
    }
    return 'Balance neutro';
  });

  protected selectUser(userId: string): void {
    this.selectedUserId.set(userId);
    this.resetDrafts();
  }

  protected readonly canAddUser = computed(
    () =>
      !!this.newUserName().trim() &&
      !!this.newUserAge() &&
      !!this.newUserWeight() &&
      !!this.newUserHeight(),
  );

  protected addUser(): void {
    const name = this.newUserName().trim();
    const age = this.newUserAge();
    const weightKg = this.newUserWeight();
    const heightCm = this.newUserHeight();
    if (!name || !age || !weightKg || !heightCm) {
      return;
    }

    const hoy = App.dateKey(new Date());
    const peso = Math.round(weightKg * 10) / 10;
    const nuevo: UserProfile = {
      id: this.createId(),
      name,
      age: Math.round(age),
      weightKg: peso,
      heightCm: Math.round(heightCm * 10) / 10,
      sex: this.newUserSex(),
      logs: {},
      weightHistory: { [hoy]: peso },
    };
    this.users.update((users) => [...users, nuevo]);
    this.selectedUserId.set(nuevo.id);
    this.newUserName.set('');
    this.newUserAge.set(null);
    this.newUserWeight.set(null);
    this.newUserHeight.set(null);
    this.newUserSex.set('masculino');
    this.showAddUser.set(false);
    this.resetDrafts();
    void this.sync.guardarPerfil(nuevo);
    void this.sync.guardarPeso(nuevo, hoy, nuevo.weightKg);
  }

  protected changeDate(date: string): void {
    if (date) {
      this.selectedDate.set(date);
      this.numberDrafts.set({});
    }
  }

  /** Valor a mostrar: el borrador mientras se edita, si no el guardado. */
  protected numberValue(field: NumberField, saved: number | null | undefined): number | null {
    const drafts = this.numberDrafts();
    return field in drafts ? (drafts[field] ?? null) : (saved ?? null);
  }

  protected setNumberDraft(field: NumberField, value: number | null): void {
    this.numberDrafts.update((drafts) => ({ ...drafts, [field]: value }));
  }

  /** Guarda el borrador al salir del campo; si quedó vacío se restaura el valor anterior. */
  protected commitNumber(field: NumberField): void {
    const drafts = this.numberDrafts();
    if (!(field in drafts)) {
      return;
    }
    const value = drafts[field];
    const { [field]: _, ...rest } = drafts;
    this.numberDrafts.set(rest);
    if (value === null || value === undefined) {
      return;
    }
    if (field === 'steps') {
      if (value !== this.currentLog().steps) this.updateSteps(value);
    } else if (App.positiveNumber(value) > 0) {
      this.updateProfile(field, value);
    }
  }

  protected updateProfile(field: ProfileField, value: string | number | null): void {
    const userId = this.activeUser()?.id;
    if (!userId) {
      return;
    }

    this.users.update((users) =>
      users.map((user) => {
        if (user.id !== userId) {
          return user;
        }

        switch (field) {
          case 'name':
            return { ...user, name: String(value ?? '').trimStart() };
          case 'sex':
            return { ...user, sex: value === 'femenino' ? 'femenino' : 'masculino' };
          case 'age':
            return { ...user, age: Math.round(App.positiveNumber(value)) };
          case 'weightKg': {
            const weightKg = App.positiveNumber(value);
            const weightHistory = weightKg
              ? { ...user.weightHistory, [this.selectedDate()]: weightKg }
              : user.weightHistory;
            const latestWeight = Object.entries(weightHistory)
              .sort(([firstDate], [secondDate]) => firstDate.localeCompare(secondDate))
              .at(-1)?.[1];

            return {
              ...user,
              weightKg: latestWeight ?? weightKg,
              weightHistory,
            };
          }
          case 'heightCm':
            return { ...user, heightCm: App.positiveNumber(value) };
        }
      }),
    );

    // Sincroniza el perfil y, si cambió el peso, el registro de ese día.
    const perfil = this.activeUser();
    if (perfil) {
      void this.sync.guardarPerfil(perfil);
      if (field === 'weightKg') {
        const peso = perfil.weightHistory[this.selectedDate()];
        if (peso) void this.sync.guardarPeso(perfil, this.selectedDate(), peso);
      }
    }
  }

  protected updateSteps(value: string | number | null): void {
    const steps = Math.round(App.positiveNumber(value));
    this.updateCurrentLog((log) => ({ ...log, steps }));
    this.sincronizarLogActual();
  }

  protected addSteps(amount: number): void {
    this.updateSteps(this.currentLog().steps + amount);
  }

  protected selectMealType(mealType: MealType): void {
    this.selectedMealType.set(mealType);
  }

  protected updateDraftName(mealType: MealType, name: string): void {
    this.mealDrafts.update((drafts) => ({
      ...drafts,
      [mealType]: { ...drafts[mealType], name },
    }));
  }

  protected updateDraftCalories(mealType: MealType, value: string | number | null): void {
    const numericValue = value === '' || value === null ? null : Number(value);
    const calories = numericValue === null || Number.isNaN(numericValue) ? null : Math.max(0, numericValue);

    this.mealDrafts.update((drafts) => ({
      ...drafts,
      [mealType]: { ...drafts[mealType], calories },
    }));
  }

  protected addMeal(mealType: MealType): void {
    const draft = this.mealDrafts()[mealType];
    const name = draft.name.trim();
    const calories = Math.round(draft.calories ?? 0);

    if (!name || calories <= 0) {
      return;
    }

    this.updateCurrentLog((log) => ({
      ...log,
      meals: {
        ...log.meals,
        [mealType]: [...log.meals[mealType], { id: this.createId(), name, calories }],
      },
    }));

    this.mealDrafts.update((drafts) => ({
      ...drafts,
      [mealType]: { name: '', calories: null },
    }));
    this.sincronizarLogActual();
  }

  protected removeMeal(mealType: MealType, itemId: string): void {
    this.updateCurrentLog((log) => ({
      ...log,
      meals: {
        ...log.meals,
        [mealType]: log.meals[mealType].filter((item) => item.id !== itemId),
      },
    }));
    this.sincronizarLogActual();
  }

  protected mealTotal(mealType: MealType): number {
    return this.currentLog().meals[mealType].reduce((total, item) => total + item.calories, 0);
  }

  protected weightDateLabel(date: string): string {
    return new Intl.DateTimeFormat('es-MX', {
      day: 'numeric',
      month: 'short',
    }).format(new Date(`${date}T12:00:00`));
  }

  protected trackByMealType(index: number, mealType: MealType): MealType {
    return mealType;
  }

  protected trackByMealItem(index: number, item: MealItem): string {
    return item.id;
  }

  /** Sube a Supabase el log del día seleccionado (si hay sesión). */
  private sincronizarLogActual(): void {
    const perfil = this.activeUser();
    if (!perfil || !this.sync.sesion()) return;
    void this.sync.guardarLog(perfil, this.selectedDate(), this.currentLog());
  }

  private updateCurrentLog(updater: (log: DayLog) => DayLog): void {
    const userId = this.activeUser()?.id;
    if (!userId) {
      return;
    }

    const date = this.selectedDate();
    this.users.update((users) =>
      users.map((user) => {
        if (user.id !== userId) {
          return user;
        }

        const currentLog = user.logs[date] ?? this.createEmptyLog();
        return {
          ...user,
          logs: {
            ...user.logs,
            [date]: updater(currentLog),
          },
        };
      }),
    );
  }

  private createEmptyLog(): DayLog {
    return {
      steps: 0,
      meals: {
        desayuno: [],
        colaciones: [],
        comida: [],
        cena: [],
      },
    };
  }

  private createEmptyDrafts(): Record<MealType, MealDraft> {
    return {
      desayuno: { name: '', calories: null },
      colaciones: { name: '', calories: null },
      comida: { name: '', calories: null },
      cena: { name: '', calories: null },
    };
  }

  private resetDrafts(): void {
    this.mealDrafts.set(this.createEmptyDrafts());
    this.numberDrafts.set({});
  }

  private createId(): string {
    return typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }

  private static positiveNumber(value: string | number | null): number {
    const numberValue = Number(value);
    return Number.isFinite(numberValue) && numberValue > 0 ? numberValue : 0;
  }

  private static dateKey(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
}
