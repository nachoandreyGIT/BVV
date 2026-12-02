import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Soporte y Ayuda | Bomberos Voluntarios de Verónica (BVV)',
  description:
    'Centro de ayuda, soporte técnico y contacto oficial de la aplicación móvil Bomberos BVV (BVV Emergencias) — Bomberos Voluntarios de Verónica.',
};

export default function SoportePage() {
  return (
    <main className="min-h-screen bg-slate-950 text-slate-200 py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-3xl mx-auto bg-slate-900 border border-slate-800 rounded-2xl p-6 sm:p-10 shadow-xl">
        <div className="border-b border-slate-800 pb-6 mb-8">
          <p className="text-xs font-bold uppercase tracking-widest text-red-400 mb-2">
            Sociedad de Bomberos Voluntarios de Verónica
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold text-white">
            Soporte y Ayuda — Bomberos BVV
          </h1>
          <p className="text-sm text-slate-400 mt-2">
            Asistencia técnica y guía de uso para vecinos de Verónica y el Partido de Punta Indio
          </p>
        </div>

        <div className="space-y-6 text-sm sm:text-base leading-relaxed text-slate-300">
          <section className="bg-red-950/30 border border-red-500/30 rounded-xl p-4">
            <h2 className="text-base font-bold text-red-300 mb-1">
              Aviso importante sobre emergencias
            </h2>
            <p className="text-slate-200 text-sm">
              La aplicación <strong>Bomberos BVV</strong> es un servicio comunitario gratuito que funciona como <strong>canal complementario</strong> de alerta al cuartel. En caso de no contar con señal de internet o ante una urgencia crítica, comuníquese siempre por teléfono a las líneas oficiales de emergencia: <strong>100 (Bomberos)</strong> o <strong>911</strong>.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-white mb-2">
              1. ¿Cómo funciona la aplicación?
            </h2>
            <ul className="list-disc pl-6 space-y-1.5">
              <li>
                <strong>Botón de AYUDA (SOS):</strong> Mantenga presionado el botón central rojo para iniciar una cuenta regresiva de 5 segundos (cancelable si fue un toque accidental). Al finalizar, se envía su ubicación GPS en primer plano y sus datos de contacto al cuartel de guardia.
              </li>
              <li>
                <strong>Centro de Avisos:</strong> Permite consultar comunicados oficiales sobre incendios, siniestros viales, cortes de calzada o alertas climáticas. Los avisos públicos pueden leerse incluso sin iniciar sesión.
              </li>
              <li>
                <strong>Sonidos de alerta:</strong> Desde <em>Mi Perfil</em> puede elegir y probar el tono de notificación que prefiera (sirena de cuartel, alarma táctica, corneta o tono del sistema).
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-white mb-2">
              2. Preguntas frecuentes
            </h2>
            <div className="space-y-3">
              <div>
                <h3 className="font-semibold text-white">
                  ¿Tiene algún costo usar la app o pedir auxilio?
                </h3>
                <p>
                  No. La descarga, el uso de la aplicación, los avisos comunitarios y la atención ante emergencias son <strong>100% gratuitos las 24 horas</strong> para toda la comunidad.
                </p>
              </div>
              <div>
                <h3 className="font-semibold text-white">
                  ¿Olvidé mi contraseña, cómo recupero el acceso?
                </h3>
                <p>
                  En la pantalla de inicio de sesión toque <em>&quot;¿Olvidaste tu contraseña? Recupérala aquí&quot;</em> e ingrese el teléfono celular y correo electrónico con los que se registró para definir una nueva clave.
                </p>
              </div>
              <div>
                <h3 className="font-semibold text-white">
                  ¿Cómo elimino mi cuenta y mis datos personales?
                </h3>
                <p>
                  Puede eliminar su cuenta de forma inmediata y permanente desde la propia aplicación ingresando a <strong>Mi Perfil → Eliminar mi cuenta y datos personales</strong>. También puede solicitarlo por correo electrónico al contacto de soporte indicado abajo.
                </p>
              </div>
              <div>
                <h3 className="font-semibold text-white">
                  ¿Por qué la app pide permiso de ubicación y notificaciones?
                </h3>
                <p>
                  La ubicación GPS se utiliza <strong>únicamente en primer plano</strong> al presionar el botón de AYUDA para guiar a las dotaciones al lugar exacto. Las notificaciones permiten avisarle cuando la unidad está en camino y enviar comunicados preventivos.
                </p>
              </div>
            </div>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-white mb-2">
              3. Contacto de Soporte Técnico
            </h2>
            <p className="mb-3">
              Si experimenta algún inconveniente técnico con la aplicación en iOS o Android, o necesita asistencia con su cuenta, escríbanos indicando su dispositivo y el detalle del problema:
            </p>
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-1.5">
              <p>
                <strong>Correo electrónico de soporte:</strong>{' '}
                <a href="mailto:nachoandrey@gmail.com" className="text-sky-400 underline">
                  nachoandrey@gmail.com
                </a>
              </p>
              <p>
                <strong>Institución:</strong> Sociedad de Bomberos Voluntarios de Verónica (Partido de Punta Indio, Buenos Aires, Argentina)
              </p>
              <p>
                <strong>Horario de respuesta de soporte técnico:</strong> Lunes a viernes de 9:00 a 18:00 hs (ART)
              </p>
            </div>
          </section>

          <section className="pt-4 border-t border-slate-800 flex flex-wrap gap-4 text-sm">
            <Link href="/privacidad" className="text-sky-400 underline hover:text-sky-300">
              Política de Privacidad y Tratamiento de Datos →
            </Link>
          </section>
        </div>
      </div>
    </main>
  );
}
