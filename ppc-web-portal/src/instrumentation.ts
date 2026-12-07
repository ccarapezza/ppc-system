// Corre una vez, al levantar el servidor del portal.
export async function register() {
  // Sólo en Node. Tiene que ir así, dentro del if: Next compila este archivo
  // también para el runtime "edge", donde la base no existe, y es esta forma
  // la que le permite dejar el import afuera.
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { warmUp } = await import('./lib/server/groups/runtime');
    warmUp();
  }
}
