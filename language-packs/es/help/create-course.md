# Crear un curso y lecciones

Ve a **Cursos** en la administración y elige añadir un curso nuevo.

1. Rellena el título, una descripción breve y una imagen. Un curso nuevo no se publica hasta que actives Publicado.
2. Fija el precio o marca el curso como gratuito. Los cursos de pago requieren configurar primero los pagos (consulta «Conectar Stripe»).
3. Añade un **módulo**. Un módulo es un capítulo que agrupa lecciones.
4. Añade **lecciones** dentro del módulo. Una lección puede contener texto, imágenes, un enlace de vídeo y archivos adjuntos. Pega el enlace del vídeo o el código de inserción de tu servicio de vídeo.
5. Crea un **grupo** (una edición del curso). Sin un grupo nadie se puede inscribir en el curso. Si solo quieres un curso que cada persona haga a su ritmo, usa el botón que crea con un clic un grupo «A tu ritmo». Consulta «Grupos y apertura gradual».
6. Cuando todo esté bien, publica el curso.

Consejos:

- Marca **vista previa** en una lección para que cualquier persona, incluso sin iniciar sesión, pueda abrirla desde la página del curso. Es una buena forma de mostrar cómo es el curso.
- Usa **Duplicar** en un curso, un módulo o una lección para copiarlo como punto de partida. Un curso copiado no está publicado. Un módulo o una lección que copies queda justo después del original y se ve enseguida si el curso está publicado. Las horas de los webinarios, los enlaces en directo y los canales de Discord no se copian, y el correo de recordatorio de un módulo copiado empieza desactivado. La copia usa los mismos archivos de imagen y adjuntos que el original, así que no elimines esos archivos de la biblioteca multimedia mientras uno de los dos los necesite.
- Los vídeos de pago deberían venir de un servicio que pueda limitar la reproducción a tu propio dominio. YouTube solo es adecuado para material abierto.
- **Los archivos adjuntos no están protegidos.** Solo quien puede abrir la lección los ve allí, pero cualquiera que reciba el enlace a un archivo puede abrirlo sin iniciar sesión, por ejemplo si un participante lo comparte. No adjuntes archivos que solo deban estar disponibles tras una compra.

Relacionado: «Grupos y apertura gradual», «Retirar participantes», «Exportar e importar un curso».

## Subtítulos del tráiler

Un vídeo en el que se habla necesita subtítulos, para quienes no pueden oírlo y para quienes lo ven sin sonido.

- **El tráiler está en un servicio de vídeo** (Bunny, Vimeo o YouTube): añade allí los subtítulos.
- **El tráiler es un enlace a un archivo de vídeo:** debajo del enlace aparece un campo para los subtítulos. Elige un archivo .vtt (WebVTT) y su idioma, y guarda el curso. Los subtítulos están activados desde el principio, y las visitas pueden desactivarlos en el reproductor.

Los subtítulos se guardan con el curso y lo acompañan cuando lo exportas o lo duplicas. Si cambias el enlace a otro vídeo, elige un archivo de subtítulos para ese. Si el campo no aparece con un archivo de vídeo, primero hay que actualizar la base de datos del sitio.

## Eliminar un curso

Un curso con compras o facturas no se puede eliminar, porque son registros contables que hay que conservar. También es así cuando la compra se ha reembolsado, la factura se ha cancelado o se ha eliminado la cuenta del comprador. Lo mismo vale para los servicios y para los eventos con inscripciones de pago. Si alguien ha empezado un pago que no está terminado, inténtalo de nuevo al día siguiente.

Haz esto en su lugar:

- **Despublícalo:** edita el curso y desactiva **Publicado**. Entonces queda cerrado para todos excepto los administradores y los instructores del curso, también para quienes lo han comprado.
- **Deja de venderlo, pero permite que los participantes conserven el acceso:** déjalo publicado, cierra la inscripción de sus grupos y desactiva **Mostrar en el catálogo**.

Un curso sin compras se puede eliminar, también cuando tiene participantes que entraron gratis. Entonces se eliminan también sus inscripciones y su progreso. Un evento que solo tiene inscripciones gratuitas también se puede eliminar, y las inscripciones desaparecen con él. Un evento con inscripciones de pago se puede despublicar: entonces ya no se muestra, tampoco a quienes se han inscrito, y no se envían recordatorios. Haz tú los reembolsos que correspondan en **Pagos**.

Una inscripción que pertenece a una compra tampoco se puede quitar, ni siquiera si el evento ahora es gratuito: muestra a qué corresponde el pago. Si alguien no va a venir, haz un reembolso en **Pagos**. La inscripción se marca entonces como reembolsada y la plaza queda libre. Si alguien ha empezado un pago para la inscripción que no está terminado, inténtalo de nuevo al día siguiente.

## Certificado al terminar el curso

En los ajustes del curso eliges **Certificado del curso**:

- **Al completar todas las lecciones**: los participantes lo reciben automáticamente. Las lecciones de coaching solo cuentan para quienes compraron coaching.
- **Cuando marques que el participante ha terminado**: abre **Usuarios**, elige el curso y pulsa el icono del certificado en la fila del participante.

Los participantes lo descargan en PDF desde la página del curso. También tiene una dirección donde cualquiera puede comprobar que es válido. Esa página solo muestra el nombre, el curso y la fecha.

Si las insignias digitales están activadas en tu sitio, los participantes también pueden descargar el certificado como **insignia digital** (Open Badges 3.0) y añadirlo a su perfil de LinkedIn. Otros servicios pueden comprobar que una insignia viene realmente de ti. Una insignia ya descargada no se puede recuperar si se retira el certificado, pero la página del certificado siempre muestra lo que es válido ahora. Las insignias las activa quien gestiona el sitio, no se hace en la administración.

El texto se cambia en **Certificados de los cursos**, debajo de la lista de cursos. Solo lo ven los administradores. El aspecto sigue tu diseño. Si se reembolsa el curso, el certificado deja de ser válido. Si solo retiras a un participante, sigue siendo válido. La copia de un curso empieza sin certificados.
