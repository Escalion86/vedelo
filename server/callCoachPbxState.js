// The settings and polling routes can live in different Next.js bundles.
// Both must stop the same listener when its owner changes the line.
const slot = Symbol.for('vedelo.callCoachPbx.scopes')
export const pbxScopes = (globalThis[slot] ??= new Map())
