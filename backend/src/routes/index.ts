import type { FastifyInstance } from 'fastify';
import type { RouteRegistrar } from '../app';
import type { AppDeps } from '../context';
import { registerAuth } from './auth';
import { registerFamilies } from './families';
import { registerGroceries, registerInventory } from './groceries';
import { registerHealth } from './health';
import { registerMenus } from './menus';
import { registerMisc } from './misc';
import { registerRecipes } from './recipes';

export function registerRoutes(_app: FastifyInstance, reg: RouteRegistrar, deps: AppDeps): void {
  registerHealth(reg, deps);
  registerAuth(reg, deps);
  registerFamilies(reg, deps);
  registerMenus(reg, deps);
  registerGroceries(reg, deps);
  registerInventory(reg, deps);
  registerRecipes(reg, deps);
  registerMisc(reg, deps);
}
