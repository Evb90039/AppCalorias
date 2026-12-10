import { TestBed } from '@angular/core/testing';
import { App } from './app';

class ResizeObserverMock {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

Object.defineProperty(globalThis, 'ResizeObserver', {
  value: ResizeObserverMock,
  writable: true,
});

function testDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function recentDate(daysAgo: number): string {
  const date = new Date();
  date.setDate(date.getDate() - daysAgo);
  return testDateKey(date);
}

type TestableApp = {
  basalCalories: () => number;
  bmi: () => number;
  stepCalories: () => number;
  calorieBalance: () => number;
  totalConsumed: () => number;
  weightChange: () => number;
  weightChangeText: () => string;
  latestWeightEntry: () => { date: string; weightKg: number } | null;
  activeUser: () => { name: string } | undefined;
  newUserName: { set: (value: string) => void };
  addUser: () => void;
  selectUser: (userId: string) => void;
  changeDate: (date: string) => void;
  updateProfile: (field: string, value: string | number | null) => void;
  updateSteps: (value: string | number | null) => void;
  updateDraftName: (mealType: string, name: string) => void;
  updateDraftCalories: (mealType: string, value: string | number | null) => void;
  addMeal: (mealType: string) => void;
};

describe('App', () => {
  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [App],
    }).compileComponents();
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('should render the main title', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('h1')?.textContent).toContain('Balance de hoy');
  });

  it('should calculate basal calories, bmi, steps and calorie balance', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance as unknown as TestableApp;

    expect(app.basalCalories()).toBe(1668);
    expect(app.bmi()).toBeCloseTo(25.95, 2);
    expect(app.stepCalories()).toBe(248);
    expect(app.calorieBalance()).toBe(1596);
  });

  it('should add meals and update the calorie balance', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance as unknown as TestableApp;

    app.updateDraftName('comida', 'Pollo con arroz');
    app.updateDraftCalories('comida', 450);
    app.addMeal('comida');

    expect(app.totalConsumed()).toBe(770);
    expect(app.calorieBalance()).toBe(1146);
  });

  it('should add users and keep their daily logs separated', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance as unknown as TestableApp;

    app.newUserName.set('Invitado');
    app.addUser();

    expect(app.activeUser()?.name).toBe('Invitado');
    expect(app.totalConsumed()).toBe(0);

    app.selectUser('usuario-principal');

    expect(app.activeUser()?.name).toBe('Mi perfil');
    expect(app.totalConsumed()).toBe(320);
  });

  it('should track weight loss or gain by date', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance as unknown as TestableApp;
    const yesterday = recentDate(1);
    const today = recentDate(0);

    app.changeDate(yesterday);
    app.updateProfile('weightKg', 75);
    app.changeDate(today);
    app.updateProfile('weightKg', 74);

    expect(app.weightChange()).toBeCloseTo(-1, 2);
    expect(app.weightChangeText()).toBe('1.0 kg perdidos');
    expect(app.latestWeightEntry()?.weightKg).toBe(74);
  });

  it('should use the closest saved weight for calculations on the selected date', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance as unknown as TestableApp;
    const yesterday = recentDate(1);
    const today = recentDate(0);

    app.changeDate(yesterday);
    app.updateProfile('weightKg', 75);
    app.changeDate(today);
    app.updateProfile('weightKg', 74);

    expect(app.basalCalories()).toBe(1658);

    app.changeDate(yesterday);

    expect(app.basalCalories()).toBe(1668);
  });

  it('should persist daily logs and restore them after reloading', async () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance as unknown as TestableApp;

    app.changeDate(recentDate(1));
    app.updateSteps(7000);
    app.updateDraftName('comida', 'Pollo con arroz');
    app.updateDraftCalories('comida', 450);
    app.addMeal('comida');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.destroy();

    const restoredFixture = TestBed.createComponent(App);
    const restoredApp = restoredFixture.componentInstance as unknown as TestableApp;

    expect(restoredApp.stepCalories()).toBe(289);
    expect(restoredApp.totalConsumed()).toBe(450);
    expect(restoredApp.calorieBalance()).toBe(1507);
  });
});
