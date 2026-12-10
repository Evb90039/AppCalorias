export type Sex = 'femenino' | 'masculino';
export type MealType = 'desayuno' | 'colaciones' | 'comida' | 'cena';

export interface MealItem {
  id: string;
  name: string;
  calories: number;
}

export interface DayLog {
  steps: number;
  meals: Record<MealType, MealItem[]>;
}

export interface UserProfile {
  id: string;
  name: string;
  age: number;
  weightKg: number;
  heightCm: number;
  sex: Sex;
  logs: Record<string, DayLog>;
  weightHistory: Record<string, number>;
}

export interface PersistedAppState {
  users: UserProfile[];
  selectedUserId: string;
  selectedDate: string;
}
