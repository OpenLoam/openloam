# Conectar Stripe

Stripe gestiona los pagos con tarjeta de cursos, servicios y eventos. Sin Stripe puedes seguir ofreciendo cursos y eventos gratuitos.

1. Crea una cuenta en Stripe y completa los datos de identidad y bancarios. Empieza en modo de prueba para poder probar una compra sin dinero real.
2. La plataforma necesita dos cosas de tu cuenta de Stripe: una clave secreta y una clave de firma para un webhook. Son secretas y nunca se introducen en la administración. Las configura en el servidor quien haya instalado o aloje tu plataforma. Pásale esa tarea o pregunta a soporte.
3. En Stripe, crea un webhook que apunte a la dirección de pagos de tu plataforma, según te indique quien la aloja.
4. Abre **Conexiones** en la administración. La tarjeta Integraciones muestra qué está configurado. Stripe aparece como «Se comprueba en el servidor» porque el navegador no puede ver las claves.
5. Haz una compra de prueba con una de las tarjetas de prueba de Stripe antes de cambiar a las claves reales.

## Impuestos

En la pestaña **Pagos**, en el apartado **Ajustes de pago**, defines tu perfil fiscal: el país, el tipo, el nombre (por ejemplo IVA), si los precios incluyen impuestos y si estás registrado a efectos fiscales. Lo más sencillo es usar precios con impuestos incluidos. Así el precio es el total.

Si dejas que Stripe Tax calcule el impuesto, tiene que estar activado en tu cuenta de Stripe y tiene un coste adicional por pago. Los precios sin impuestos también requieren registros fiscales en Stripe.

## Si todavía no quieres vender

Puedes desactivar el módulo de pagos en **Ajustes** → Módulos. Entonces se oculta la pestaña Pagos, con el perfil fiscal. El contenido de pago sigue siendo visible, pero sin precios ni botones de compra, y con un botón Contactar en su lugar. Quienes ya han comprado conservan el acceso.

Los reembolsos se hacen desde la pestaña **Pagos**. Pasan por Stripe y no se pueden deshacer.
