import { AuthCta } from '@/components/landing/AuthCta';
import { BoardFigure } from '@/components/landing/BoardFigure';
import { LinkFlow } from '@/components/landing/LinkFlow';

const FACTS = [
  {
    title: 'Identidad de fábrica',
    body: 'Cada placa sale con su propia clave y habla con la nube por un canal cifrado.',
  },
  {
    title: 'Actualizaciones firmadas',
    body: 'Recibe mejoras por Wi‑Fi y sólo instala el firmware firmado por PPC.',
  },
  {
    title: 'Sigue sin internet',
    body: 'Los horarios corren en la placa, con su propio reloj, aunque se corte la conexión.',
  },
];

const HELP = [
  {
    q: 'No aparece la red PPC-AP_',
    a: 'Aparece unos segundos después de enchufar la placa. Cuando la placa ya está conectada, la red se apaga sola si nadie la usa por 3 minutos: desenchufá la placa y volvé a enchufarla para que aparezca de nuevo.',
  },
  {
    q: 'No se abre la página de la placa',
    a: (
      <>
        Con el celular conectado a <span className="font-semibold text-ink">PPC-AP_</span>, abrí el navegador y
        entrá a <span className="break-words font-semibold text-ink">http://172.217.28.15</span>.
      </>
    ),
  },
  {
    q: 'La placa no se conecta a mi Wi‑Fi',
    a: 'Tiene que ser una red de 2,4 GHz: la placa no ve las de 5 GHz. Revisá la clave y que la señal llegue hasta donde está la placa.',
  },
  {
    q: 'La página de la placa no muestra el código',
    a: 'Todavía no llegó a la nube. Dejá la página abierta un par de minutos: el código aparece solo. Si no aparece, revisá en la página de la placa que esté conectada a tu Wi‑Fi.',
  },
  {
    q: 'El portal dice que el código es incorrecto o venció',
    a: 'Abrí de nuevo Vincular en la placa y usá el código que aparece ahora. Después de 5 intentos fallidos hay que esperar unos minutos.',
  },
  {
    q: 'La placa ya está vinculada a otra cuenta',
    a: 'Cada placa tiene un solo dueño. Quien la tiene puede desvincularla desde Mis placas, y después la vinculás vos.',
  },
];

export default function Home() {
  return (
    <>
      {/* Hero */}
      <section className="mx-auto max-w-[1240px] px-4 sm:px-6 lg:px-8">
        <div className="grid items-center gap-x-10 pt-10 lg:grid-cols-12 lg:pt-6">
          <div className="lg:col-span-5">
            <h1 className="display text-[clamp(2.4rem,5vw,3.6rem)]">Controlá tu cultivo desde el celular</h1>
            <p className="mt-5 max-w-[46ch] text-[17px] leading-relaxed text-ink-soft">
              El portal de las placas PPC. Mirá temperatura, humedad y VPD en vivo, prendé y apagá cada salida y revisá
              sus horarios.
            </p>
            <div className="mt-8">
              <AuthCta />
            </div>
            <a
              href="#vincular"
              className="mt-6 inline-flex items-center gap-2 text-[15px] font-semibold text-cobalt underline-offset-4 hover:underline"
            >
              ¿Ya tenés una placa? Mirá cómo vincularla
              <span aria-hidden>↓</span>
            </a>
          </div>
          <div className="-mx-4 sm:mx-0 lg:col-span-7">
            <BoardFigure />
          </div>
        </div>

        <ul className="grid border-t border-line sm:grid-cols-3">
          {FACTS.map((f) => (
            <li key={f.title} className="border-line py-6 sm:pr-8 sm:[&:not(:first-child)]:border-l sm:[&:not(:first-child)]:pl-8 [&:not(:first-child)]:border-t sm:[&:not(:first-child)]:border-t-0">
              <h2 className="text-[15px] font-semibold">{f.title}</h2>
              <p className="mt-1 text-[15px] leading-relaxed text-ink-soft">{f.body}</p>
            </li>
          ))}
        </ul>
      </section>

      <LinkFlow />

      {/* Ayuda */}
      <section id="ayuda" className="mx-auto max-w-[1240px] px-4 py-16 sm:px-6 lg:px-8 lg:py-24" aria-labelledby="ayuda-titulo">
        <div className="grid gap-10 lg:grid-cols-12">
          <div className="lg:col-span-4">
            <h2 id="ayuda-titulo" className="display text-[clamp(1.9rem,3vw,2.6rem)]">
              Si algo no sale
            </h2>
            <p className="mt-4 max-w-[40ch] text-[16px] text-ink-soft">
              Lo que más se traba al vincular una placa, y cómo destrabarlo.
            </p>
          </div>
          <dl className="grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:col-span-8">
            {HELP.map((item) => (
              <div key={item.q} className="border-t border-line pt-4">
                <dt className="text-[16px] font-semibold">{item.q}</dt>
                <dd className="mt-1.5 text-[15px] leading-relaxed text-ink-soft">{item.a}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      {/* Cierre */}
      <section className="bg-ink text-white">
        <div className="mx-auto flex max-w-[1240px] flex-col gap-6 px-4 py-12 sm:px-6 md:flex-row md:items-center md:justify-between lg:px-8">
          <h2 className="display max-w-[22ch] text-[clamp(1.6rem,2.6vw,2.2rem)]">
            Creá tu cuenta y vinculá tu primera placa
          </h2>
          <AuthCta tone="dark" />
        </div>
      </section>
    </>
  );
}
