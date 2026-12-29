# Usar tu propio dominio

Tu sitio puede funcionar en tu propia dirección, por ejemplo www.tunombre.com.

1. **Compra un dominio o usa uno que ya tengas** en un registrador de dominios.
2. **Añade el dominio en tu proveedor de alojamiento.** El proveedor que aloja el sitio te muestra qué registros DNS crear (normalmente un CNAME para www y un registro A para el dominio sin www). Créalos en tu registrador. El dominio puede tardar desde unos minutos hasta un día en funcionar.
3. **Espera al certificado de seguridad (https).** Normalmente se emite automáticamente cuando los registros DNS son correctos. El sitio tiene que usar https.
4. **Indica a la plataforma su nueva dirección.** Abre **Ajustes** en la administración y define la **URL del sitio web**. Los correos la usan para sus enlaces, así que un valor incorrecto o vacío da enlaces incorrectos en los correos. También la usa el mapa del sitio, que ayuda a los buscadores a encontrar tus páginas. Puedes enviarlo en Google Search Console: tu dirección seguida de `/sitemap.xml`.
5. **Actualiza los demás servicios que conocen tu dirección**: la dirección del sitio y las direcciones de redirección permitidas del servicio de inicio de sesión (si no, los enlaces para restablecer la contraseña dejan de funcionar), la dirección del webhook de Stripe si contiene la dirección antigua y la lista de dominios de tu servicio de vídeo para que los vídeos se sigan reproduciendo.
6. **Dirección del remitente de los correos.** Si envías desde tu propio dominio, el servicio de correo necesita que lo verifiques con algunos registros DNS para que los correos lleguen de forma fiable.

Los pasos 2, 5 y 6 se hacen fuera de la administración. Si no tienes acceso, pregunta a quien aloje tu plataforma. Para probarlo, abre la dirección nueva, inicia sesión y envíate un correo para restablecer la contraseña.
