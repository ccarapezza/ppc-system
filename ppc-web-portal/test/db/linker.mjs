// OpenRemote simulado: los vínculos placa-cuenta, en memoria.
//   state.down      true: no responde nada (como sin red)
//   state.failOn    nombre de una operación que no responde
//   state.reject    (operación, cuenta, placa) => true si OpenRemote rechaza
//                   ese pedido en particular (403), como con una cuenta borrada
//   state.before    (operación, cuenta, placa) => promesa: para demorar un
//                   pedido o hacer algo justo antes
export function fakeLinker() {
  const links = new Set();
  const state = { down: false, failOn: null, reject: null, before: null, calls: [], reads: [] };
  const key = (userId, assetId) => `${userId} ${assetId}`;
  const fail = (operation, status) =>
    Object.assign(new Error(`OpenRemote ${operation}: ${status ? `HTTP ${status}` : 'sin respuesta'}`), { status, cloud: true });
  const guard = async (operation, userId, assetId) => {
    if (state.before) await state.before(operation, userId, assetId);
    if (state.down || state.failOn === operation) throw fail(operation, state.down ? 0 : 503);
    if (state.reject?.(operation, userId, assetId)) throw fail(operation, 403);
  };
  return {
    state,
    seed: (userId, assetId) => links.add(key(userId, assetId)),
    remove: (userId, assetId) => links.delete(key(userId, assetId)),
    all: () => [...links].sort(),
    owners: (assetId) => [...links].filter((l) => l.endsWith(` ${assetId}`)).map((l) => l.split(' ')[0]).sort(),
    async assetOwners(assetId) {
      state.reads.push(assetId);
      await guard('assetOwners', null, assetId);
      return [...links].filter((l) => l.endsWith(` ${assetId}`)).map((l) => l.split(' ')[0]);
    },
    async allLinks() {
      await guard('allLinks', null, null);
      return [...links].map((l) => ({ userId: l.split(' ')[0], assetId: l.split(' ')[1] }));
    },
    async linkAsset(userId, assetId) {
      await guard('linkAsset', userId, assetId);
      state.calls.push(['link', userId, assetId]);
      links.add(key(userId, assetId));
    },
    async unlinkAsset(userId, assetId) {
      await guard('unlinkAsset', userId, assetId);
      state.calls.push(['unlink', userId, assetId]);
      links.delete(key(userId, assetId));
    },
  };
}
