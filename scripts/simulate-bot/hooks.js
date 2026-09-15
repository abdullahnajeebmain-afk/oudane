// FILE: oudane/scripts/simulate-bot/hooks.js
//
// Node module resolve hook, loaded by register.js. Two jobs:
//   * lib/waBot.js imports './whatsapp' — hand it the fake instead
//   * Next lets lib/ files import './supabaseAdmin' without an extension; plain
//     Node needs '.js', so add it for relative imports made from lib/

const FAKE = new URL('./fake-whatsapp.js', import.meta.url).href;

export async function resolve(specifier, context, next) {
  if (specifier === './whatsapp' || specifier === './whatsapp.js') {
    return { url: FAKE, shortCircuit: true };
  }
  const fromLib = context.parentURL && /\/lib\/[^/]+$/.test(context.parentURL);
  if (fromLib && specifier.startsWith('./') && !/\.[cm]?js$/.test(specifier)) {
    return next(`${specifier}.js`, context);
  }
  return next(specifier, context);
}
