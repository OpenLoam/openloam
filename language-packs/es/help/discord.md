# Conectar Discord con tu propio bot

Con Discord conectado, la plataforma puede crear una estructura de canales para cada curso, asignar a los participantes los roles adecuados, publicar las entradas de tu blog y enviar recordatorios. Tu sitio lo hace a través de un **bot**, y cada sitio necesita el suyo. No compartas nunca un bot entre sitios: quien tiene su token controla el bot en todos los servidores a los que se ha unido.

Tienes que ser administrador de tu servidor de Discord. Los pasos 3, 4 y 8 se hacen donde está alojado tu sitio. Si lo aloja otra persona, envíale esta página.

## 1. Crear el bot

1. Abre el [Discord Developer Portal](https://discord.com/developers/applications) y elige **New Application**. Ponle un nombre que tus participantes reconozcan, por ejemplo el de tu sitio.
2. Abre **Bot** en el menú. Elige el nombre y la imagen del bot. Es lo que los participantes ven en Discord.
3. Es preferible desactivar **Public Bot**, para que nadie más pueda invitar al bot. Si Discord no lo permite, abre primero **Installation** y pon el enlace de instalación en **None**.

## 2. Copiar tres valores

- **Token del bot:** en **Bot**, elige **Reset Token** y cópialo. Solo se muestra una vez.
- **Client ID** y **Client Secret:** en **OAuth2**.

El token y el client secret son contraseñas. No los pegues nunca en un chat, un correo o un documento. Usa un gestor de contraseñas si tienes que pasárselos a alguien.

## 3. Guardar los valores en el servidor

| Dónde | Nombre | Valor |
|---|---|---|
| Supabase → Edge Functions → Secrets | `DISCORD_BOT_TOKEN` | el token del bot |
| Supabase → Edge Functions → Secrets | `DISCORD_CLIENT_ID` | el client ID |
| Supabase → Edge Functions → Secrets | `DISCORD_CLIENT_SECRET` | el client secret |
| Vercel → Settings → Environment Variables | `DISCORD_BOT_TOKEN` | otra vez el token del bot |
| Vercel → Settings → Environment Variables | `DISCORD_GUILD_ID` | el ID del servidor del paso 7 |

Vercel solo usa los valores nuevos después de un nuevo despliegue.

## 4. Permitir que los participantes conecten su cuenta

En **OAuth2** → **Redirects**, añade esta dirección y guarda:

`https://<project-ref>.supabase.co/functions/v1/discord-link`

Sustituye `<project-ref>` por el ID de tu proyecto de Supabase. Es la primera parte de la dirección del proyecto. La dirección tiene que coincidir exactamente.

## 5. Invitar al bot a tu servidor

Sustituye `<client-id>` en este enlace por tu Client ID y ábrelo en el navegador:

`https://discord.com/oauth2/authorize?client_id=<client-id>&scope=bot&permissions=326685953040`

Elige tu servidor y acepta. El enlace pide exactamente estos permisos: View Channels, Manage Channels, Manage Roles, Send Messages, Create Public Threads, Send Messages in Threads y Manage Threads (necesario para etiquetar los hilos de las lecciones). El bot no necesita ser administrador.

Si quieres que los eventos de tu sitio aparezcan también como eventos en Discord, da además al rol del bot los permisos **Create Events** y **Connect** en los ajustes del servidor.

## 6. Colocar el rol del bot en el lugar correcto

Abre **Server Settings** → **Roles** en Discord. El bot solo puede asignar roles que estén **por debajo** del suyo.

- Arrastra el rol del bot por encima de los roles de los cursos y del rol de miembro.
- Déjalo por debajo de tus roles de administrador y de moderador.

## 7. Añadir el ID del servidor

1. En Discord, abre **User Settings** → **Advanced** y activa **Developer Mode**.
2. Haz clic derecho en el icono de tu servidor y elige **Copy Server ID**.
3. En la administración, abre **Conexiones**, pégalo en **ID del servidor de Discord (Guild ID)** y guarda.

Después elige **Comprobar Discord** debajo del campo. Te dice si el token funciona, si el bot está en el servidor, qué permisos faltan, si su rol está lo bastante arriba y si los participantes pueden conectar su cuenta. No cambia nada en Discord. Usa los valores de Supabase, así que comprueba tú los de Vercel.

Si `DISCORD_GUILD_ID` también está definido en Supabase, se usa en lugar del campo. **Comprobar Discord** te avisa cuando es así.

Ahora puedes activar el hilo de Discord en las lecciones que quieras y elegir **Crear la estructura de Discord** en el curso. **Sincronizar Discord** añade más adelante lo que falte y no elimina nada.

## 8. Activar los avisos de comentarios y comprobar

Esta parte la ejecuta desde un terminal quien aloja el sitio. Permite que la plataforma busque mensajes nuevos de Discord una vez por hora:

1. Ejecuta `scripts/setup/cron-discord.sql` en la base de datos, después de `cron.sql`.
2. Ejecuta `node scripts/setup/verify-install.mjs --discord` para comprobar la instalación.

Los comandos con todas sus variables están en «Cron jobs» y «Verifying an installation», en la guía de instalación, `docs/self-hosting.md`, que viene con el código.

## Ajustes opcionales

| Dónde | Nombre | Qué hace |
|---|---|---|
| Supabase | `DISCORD_INVITE_URL` | Añade una invitación a tu servidor en los correos de eventos. |
| Supabase | `DISCORD_VOICE_URL` | El enlace que se usa para los eventos sin enlace propio. |
| Supabase y Vercel | `DISCORD_MEMBER_ROLE_ID` | El rol que reciben los miembros al conectar su cuenta. Si no está en Supabase, **Comprobar Discord** se salta este rol. |
| Vercel | `DISCORD_FORUM_CHANNEL_ID` | El canal de foro para las entradas del blog y los boletines. |
| Vercel | `DISCORD_VOICE_CHANNEL_ID` | El canal de voz que se usa para los eventos de Discord. |
| Vercel | `VITE_DISCORD_INVITE_URL`, `VITE_DISCORD_CHANNEL_URL` | Enlaces a tu servidor en el sitio. |
| Vercel | `VITE_DISCORD_GUILD_ID` | Hace que funcione «Abrir en Discord» en las lecciones. |
| Vercel | `VITE_DISCORD_BOT_NAME` | El nombre del bot en los textos del sitio. |

Los nombres que empiezan por `VITE_` son visibles para todas las visitas. No pongas nunca un token ni un secreto en ellos.

## Si algo va mal

Empieza con **Comprobar Discord** en **Conexiones**, en la administración. Indica los fallos más habituales.

- **403 o «Missing Permissions»:** al bot le falta un permiso, o su rol está por debajo del rol que debe asignar. Revisa los pasos 5 y 6.
- **401:** el token es incorrecto o se ha restablecido. Copia uno nuevo y guárdalo tanto en Supabase como en Vercel.
- **400 al crear los canales de foro:** Discord no ha aceptado las etiquetas o los ajustes del canal. Es un fallo de la plataforma, no de tu configuración. Envía a soporte el mensaje del registro de Supabase.
- **«Invalid OAuth2 redirect_uri» cuando un participante se conecta:** la dirección del paso 4 no coincide exactamente.
- **No pasa nada y el registro de Supabase dice `EarlyDrop`:** si aparece justo después de iniciarse la función, esta ha fallado. Vuelve a desplegar las funciones o ponte en contacto con soporte.
- **El token se ha filtrado:** elige **Reset Token** enseguida. El antiguo deja de funcionar y guardas el nuevo como en el paso 3.
