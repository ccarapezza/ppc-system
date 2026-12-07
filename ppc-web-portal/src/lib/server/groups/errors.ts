// Un pedido que no se puede cumplir, con el estado HTTP y el texto que ve la
// persona. `extra` viaja en la respuesta (por ejemplo, entre qué grupos elegir).
export class GroupError extends Error {
  status: number;
  code: string;
  extra: Record<string, unknown>;
  // Para reconocerlo sin instanceof: el servidor puede cargar este módulo más de una vez
  readonly groupError = true;

  constructor(status: number, code: string, message: string, extra: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export const notFound = () => new GroupError(404, 'not_found', 'Ese grupo no existe o no sos parte de él.');
export const ownersOnly = () => new GroupError(403, 'owners_only', 'Eso lo puede hacer sólo quien es dueño del grupo.');

export function isGroupError(err: unknown): err is GroupError {
  return typeof err === 'object' && err !== null && (err as { groupError?: unknown }).groupError === true;
}
