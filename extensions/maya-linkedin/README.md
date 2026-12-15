# Maya para LinkedIn (extensión de Chrome)

Hace en tu Chrome, con tu cuenta de LinkedIn, lo que Maya decide en Marketing › Maya › LinkedIn: invitar con una nota,
escribir y leer las respuestas para conseguir el permiso de enviar correos (SQL 213, función `maya-linkedin`).

## Instalar
1. Chrome → `chrome://extensions` → activa **Modo de desarrollador** → **Cargar descomprimida** → elige esta carpeta.
2. En la app: Marketing › Maya › LinkedIn › Extensión → **Conseguir código de conexión**.
3. Abre la extensión (icono de Maya) → pega el código → **Conectar**.
4. Con un perfil de LinkedIn abierto, pulsa **Probar en esta pestaña**: dice qué botones encuentra sin pulsar nada.

## Cómo trabaja
- Cada minuto pregunta a Maya si toca algo. Maya decide el ritmo: solo en el horario y días fijados, unos minutos entre
  acciones y con límites diarios de invitaciones, mensajes y visitas.
- Lo hace en una pestaña propia, en segundo plano. Escribe a ritmo de persona.
- Si LinkedIn muestra un aviso (límite de invitaciones, comprobación de seguridad, restricción, sesión cerrada) se para
  y avisa. Nunca intenta saltarse una comprobación. Se reanuda desde la app.
- No envía InMails (solo escribe a quien ya es contacto de primer grado).

LinkedIn no permite la automatización en sus condiciones y puede restringir cuentas: mantén los límites bajos.
