// FILE: oudane/scripts/simulate-bot/register.js — installs hooks.js (see run.js).
import { register } from 'node:module';

register('./hooks.js', import.meta.url);
