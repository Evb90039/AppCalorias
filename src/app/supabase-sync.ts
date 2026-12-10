import { isPlatformBrowser } from '@angular/common';
import { Injectable, PLATFORM_ID, inject, signal } from '@angular/core';
import { SupabaseClient, createClient } from '@supabase/supabase-js';
import { environment } from '../environments/environment';
import { DayLog, MealType, UserProfile } from './calorie-models';

// Filas de la BD (esquema supabase/001_schema.sql).
interface AppUserRow {
  id: string;
  client_id: string;
  name: string;
  age: number;
  sex: string;
  height_cm: number;
  weight_kg: number;
}
interface DayLogRow {
  id: string;
  app_user_id: string;
  log_date: string;
  steps: number;
}
interface MealRow {
  day_log_id: string;
  client_id: string;
  meal_type: MealType;
  name: string;
  calories: number;
}
interface WeightRow {
  app_user_id: string;
  entry_date: string;
  weight_kg: number;
}

const MEAL_TYPES: MealType[] = ['desayuno', 'colaciones', 'comida', 'cena'];

@Injectable({ providedIn: 'root' })
export class SupabaseSync {
  private readonly platformId = inject(PLATFORM_ID);
  private client: SupabaseClient | null = null;
  readonly uid = signal(''); // auth.users.id de la sesión (owner_id en la BD)

  // id del cliente (UserProfile.id) -> uuid de la fila app_users
  private readonly uuids = new Map<string, string>();

  readonly listo = signal(false); // ya se verificó la sesión inicial
  readonly sesion = signal(false); // hay usuario autenticado
  readonly sincronizando = signal(false);
  readonly syncError = signal('');

  get habilitado(): boolean {
    return environment.enableSupabaseSync && this.client !== null;
  }

  async init(): Promise<void> {
    if (!environment.enableSupabaseSync || !isPlatformBrowser(this.platformId)) {
      this.listo.set(true);
      return;
    }
    this.client = createClient(environment.supabaseUrl, environment.supabaseAnonKey);
    const { data } = await this.client.auth.getSession();
    this.aplicarSesion(data.session?.user.id);
    this.client.auth.onAuthStateChange((_evento, session) =>
      this.aplicarSesion(session?.user.id),
    );
    this.listo.set(true);
  }

  private aplicarSesion(uid: string | undefined): void {
    this.uid.set(uid ?? '');
    this.sesion.set(!!uid);
  }

  async entrar(email: string, password: string): Promise<void> {
    const { error } = await this.client!.auth.signInWithPassword({ email, password });
    if (error) throw new Error(this.traducir(error.message));
  }

  async crearCuenta(email: string, password: string): Promise<void> {
    const { error } = await this.client!.auth.signUp({ email, password });
    if (error) throw new Error(this.traducir(error.message));
  }

  async salir(): Promise<void> {
    await this.client?.auth.signOut();
  }

  // ===== Carga inicial: BD -> modelo de la app =====
  async cargarTodo(): Promise<UserProfile[]> {
    if (!this.sesion()) return [];
    const c = this.client!;
    const { data: appUsers, error } = await c
      .from('app_users')
      .select('id, client_id, name, age, sex, height_cm, weight_kg');
    if (error) return this.falla(error.message, []);
    const perfiles = (appUsers ?? []) as AppUserRow[];
    if (!perfiles.length) return [];

    this.uuids.clear();
    perfiles.forEach((p) => this.uuids.set(p.client_id, p.id));
    const ids = perfiles.map((p) => p.id);

    const [logsRes, pesosRes] = await Promise.all([
      c.from('day_logs').select('id, app_user_id, log_date, steps').in('app_user_id', ids),
      c.from('weight_entries').select('app_user_id, entry_date, weight_kg').in('app_user_id', ids),
    ]);
    if (logsRes.error) return this.falla(logsRes.error.message, []);
    if (pesosRes.error) return this.falla(pesosRes.error.message, []);

    const logs = (logsRes.data ?? []) as DayLogRow[];
    const logIds = logs.map((l) => l.id);
    const comidas = logIds.length
      ? (((await c.from('meal_entries')
          .select('day_log_id, client_id, meal_type, name, calories')
          .in('day_log_id', logIds)).data ?? []) as MealRow[])
      : [];

    const comidasPorLog = new Map<string, MealRow[]>();
    for (const m of comidas) {
      const lista = comidasPorLog.get(m.day_log_id) ?? [];
      lista.push(m);
      comidasPorLog.set(m.day_log_id, lista);
    }

    const logsPorUsuario = new Map<string, DayLogRow[]>();
    for (const l of logs) {
      const lista = logsPorUsuario.get(l.app_user_id) ?? [];
      lista.push(l);
      logsPorUsuario.set(l.app_user_id, lista);
    }
    const pesosPorUsuario = new Map<string, Record<string, number>>();
    for (const w of (pesosRes.data ?? []) as WeightRow[]) {
      const mapa = pesosPorUsuario.get(w.app_user_id) ?? {};
      mapa[w.entry_date] = w.weight_kg;
      pesosPorUsuario.set(w.app_user_id, mapa);
    }

    return perfiles.map((p) => {
      const logsDelUsuario: UserProfile['logs'] = {};
      for (const l of logsPorUsuario.get(p.id) ?? []) {
        const meals: DayLog['meals'] = { desayuno: [], colaciones: [], comida: [], cena: [] };
        for (const m of comidasPorLog.get(l.id) ?? []) {
          meals[m.meal_type]?.push({ id: m.client_id, name: m.name, calories: m.calories });
        }
        logsDelUsuario[l.log_date] = { steps: l.steps, meals };
      }
      return {
        id: p.client_id,
        name: p.name,
        age: p.age,
        weightKg: p.weight_kg,
        heightCm: p.height_cm,
        sex: p.sex === 'femenino' ? 'femenino' : 'masculino',
        logs: logsDelUsuario,
        weightHistory: pesosPorUsuario.get(p.id) ?? {},
      };
    });
  }

  // ===== Escrituras: app -> BD =====

  /** Inserta/actualiza el perfil en app_users y devuelve su uuid. */
  async guardarPerfil(p: UserProfile): Promise<string | null> {
    if (!this.sesion()) return null;
    return this.run(async () => {
      const { data, error } = await this.client!.from('app_users')
        .upsert(
          {
            owner_id: this.uid(),
            client_id: p.id,
            name: p.name,
            age: p.age,
            sex: p.sex,
            height_cm: p.heightCm,
            weight_kg: p.weightKg,
          },
          { onConflict: 'owner_id,client_id' },
        )
        .select('id')
        .single();
      if (error) throw new Error(error.message);
      const uuid = (data as { id: string }).id;
      this.uuids.set(p.id, uuid);
      return uuid;
    });
  }

  /** Guarda pasos + comidas del día (borra comidas que ya no estén en el log). */
  async guardarLog(p: UserProfile, fecha: string, log: DayLog): Promise<void> {
    const appUserId = await this.uuidDe(p);
    if (!appUserId) return;
    await this.run(async () => {
      const { data, error } = await this.client!.rpc('upsert_day_log', {
        p_app_user_id: appUserId,
        p_log_date: fecha,
        p_steps: log.steps,
      });
      if (error) throw new Error(error.message);
      const dayLogId = data as string;

      const items = (Object.entries(log.meals) as [MealType, DayLog['meals'][MealType]][]).flatMap(
        ([tipo, arr]) =>
          arr.map((m) => ({
            day_log_id: dayLogId,
            client_id: m.id,
            meal_type: tipo,
            name: m.name,
            calories: m.calories,
          })),
      );
      if (items.length) {
        const { error: errUp } = await this.client!.from('meal_entries').upsert(items, {
          onConflict: 'day_log_id,client_id',
        });
        if (errUp) throw new Error(errUp.message);
      }
      // Elimina comidas que ya no estén en el log (borrados en la app).
      const vigentes = items.map((i) => i.client_id);
      let del = this.client!.from('meal_entries').delete().eq('day_log_id', dayLogId);
      if (vigentes.length) del = del.not('client_id', 'in', `(${vigentes.join(',')})`);
      const { error: errDel } = await del;
      if (errDel) throw new Error(errDel.message);
    });
  }

  /** Guarda el peso de una fecha para el perfil. */
  async guardarPeso(p: UserProfile, fecha: string, pesoKg: number): Promise<void> {
    const appUserId = await this.uuidDe(p);
    if (!appUserId) return;
    await this.run(async () => {
      const { error } = await this.client!.rpc('upsert_weight_entry', {
        p_app_user_id: appUserId,
        p_entry_date: fecha,
        p_weight_kg: pesoKg,
      });
      if (error) throw new Error(error.message);
    });
  }

  // ===== Internos =====

  /** Devuelve el uuid de app_users; si el perfil aún no existe en la BD lo crea. */
  private async uuidDe(p: UserProfile): Promise<string | null> {
    if (!this.sesion()) return null;
    return this.uuids.get(p.id) ?? (await this.guardarPerfil(p));
  }

  /** Envuelve una operación de red: flag de sincronización y captura de error. */
  private async run<T>(op: () => Promise<T>): Promise<T | null> {
    this.sincronizando.set(true);
    try {
      const result = await op();
      this.syncError.set('');
      return result;
    } catch (e) {
      this.syncError.set((e as Error).message);
      return null;
    } finally {
      this.sincronizando.set(false);
    }
  }

  private falla<T>(mensaje: string, valor: T): T {
    this.syncError.set(mensaje);
    return valor;
  }

  private traducir(mensaje: string): string {
    if (mensaje.includes('Invalid login')) return 'Correo o contraseña incorrectos.';
    if (mensaje.includes('already registered')) return 'Ese correo ya está registrado.';
    return mensaje;
  }
}
