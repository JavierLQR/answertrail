"""Dibuja el diagrama de arquitectura de AnswerTrail (fases 1 a 4) en architecture.svg.

Uso: python3 docs/architecture/diagram.py
Solo usa la librería estándar. Cada icono de icons/ va incrustado una sola vez en el SVG (como
<symbol>) y se reutiliza con <use>, así el archivo pesa poco y GitHub lo muestra sin cargar nada de
fuera. Para mover algo, cambia sus coordenadas aquí y vuelve a ejecutarlo.
"""

import base64
from html import escape
from pathlib import Path

HERE = Path(__file__).parent
W, H = 1900, 1640
INK = "#232f3e"  # el azul oscuro de AWS
GREY = "#545b64"
SOFT = "#879196"
FONT = "'Segoe UI', Roboto, Helvetica, Arial, sans-serif"

used_icons: set[str] = set()
parts: list[str] = []


def text(x: float, y: float, value: str, size: int = 12, weight: str = "normal",
         anchor: str = "middle", color: str = INK) -> None:
    for i, line in enumerate(value.split("\n")):
        parts.append(f'<text x="{x}" y="{y + i * (size + 3)}" font-size="{size}" '
                     f'font-weight="{weight}" text-anchor="{anchor}" fill="{color}">'
                     f'{escape(line)}</text>')


def icon(name: str, cx: float, cy: float, size: float) -> None:
    used_icons.add(name)
    parts.append(f'<use href="#i-{name}" x="{cx - size / 2}" y="{cy - size / 2}" '
                 f'width="{size}" height="{size}"/>')


def node(name: str, cx: float, cy: float, label: str, size: float = 48) -> None:
    """Un icono con su nombre debajo."""
    icon(name, cx, cy, size)
    text(cx, cy + size / 2 + 16, label)


def service(x: float, y: float, title: str, items: list[tuple[str, str]], note: str = "",
            w: float = 340, h: float = 160) -> None:
    """Un microservicio: un grupo con su nombre y sus piezas en fila."""
    parts.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="8" fill="#fafbfb" '
                 f'stroke="{SOFT}" stroke-dasharray="6 4"/>')
    text(x + 14, y + 24, title, 14, "bold", "start")
    if note:
        text(x + w - 14, y + 24, note, 11, anchor="end", color=GREY)
    step = w / len(items)
    for i, (name, label) in enumerate(items):
        node(name, x + step * (i + 0.5), y + 82, label, 44)


def label_on_line(x: float, y: float, value: str) -> None:
    """Un texto encima de una línea, con fondo blanco para que no la cruce."""
    width = len(value) * 6.2 + 12
    parts.append(f'<rect x="{x - width / 2}" y="{y - 10}" width="{width}" height="18" rx="3" '
                 f'fill="#ffffff"/>')
    text(x, y + 4, value, 11, color=GREY)


def arrow(*points: tuple[float, float], both: bool = False) -> None:
    d = " ".join(f"{x},{y}" for x, y in points)
    start = ' marker-start="url(#tail)"' if both else ""
    parts.append(f'<polyline points="{d}" fill="none" stroke="{GREY}" stroke-width="1.5" '
                 f'stroke-linejoin="round" marker-end="url(#head)"{start}/>')


def line(*points: tuple[float, float]) -> None:
    d = " ".join(f"{x},{y}" for x, y in points)
    parts.append(f'<polyline points="{d}" fill="none" stroke="{GREY}" stroke-width="1.5"/>')


def badge(cx: float, cy: float, n: int, r: float = 13) -> None:
    """El número de un paso del flujo, como en las arquitecturas de referencia de AWS."""
    parts.append(f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="{INK}"/>')
    text(cx, cy + r * 0.38, str(n), int(r * 1.05), "bold", color="#ffffff")


# Cabecera
text(40, 52, "AnswerTrail", 28, "bold", "start")
text(40, 80, "Arquitectura de las fases 1 a 4 · microservicios serverless orientados a eventos", 15,
     anchor="start", color=GREY)
parts.append(f'<line x1="40" y1="100" x2="{W - 40}" y2="100" stroke="#d5dbdb"/>')

# El grupo "AWS Cloud": todo lo que corre en AWS (LocalStack) va dentro
parts.append(f'<rect x="300" y="130" width="1280" height="1150" fill="none" stroke="{INK}" '
             f'stroke-width="1.5"/>')
parts.append(f'<rect x="300" y="130" width="196" height="28" fill="{INK}"/>')
text(312, 149, "AWS Cloud · LocalStack", 13, "bold", "start", "#ffffff")

# Fuera de AWS, a la izquierda: Google, los usuarios y Pusher
node("google", 150, 230, "Google\nlogin con OAuth")
node("users", 150, 560, "Usuarios\n(navegador)", 60)
node("external", 150, 890, "Pusher\navisos en vivo")
arrow((150, 296), (150, 526), both=True)
badge(122, 410, 1)

# La web y la entrada a la API
node("s3", 410, 230, "Web estática\nNext.js en S3", 52)
node("api-gateway", 410, 560, "API Gateway REST\n+ authorizer JWT", 56)
arrow((182, 545), (240, 545), (240, 230), (380, 230))
label_on_line(310, 230, "carga la web")
arrow((182, 575), (380, 575))
label_on_line(281, 575, "fetch con cookies")

# API Gateway → los servicios de la fase 1 (los de la derecha también cuelgan de él: ver la nota)
line((440, 560), (480, 560))
line((480, 250), (480, 820))
for y in (250, 440, 630, 820):
    arrow((480, y), (528, y))

service(530, 170, "accounts", [("lambda", "api\nauthorizer"), ("dynamodb", "tabla\n+ Streams"),
                               ("lambda", "relay\nlimits"), ("ssm", "claves JWT")], "login y equipo")
service(530, 360, "documents", [("s3", "PDF y texto"), ("lambda", "api · extractor\nindexed · limits"),
                                ("dynamodb", "tabla\n+ Streams"), ("lambda", "relay")])
service(530, 550, "questionnaires", [("s3", "Excel"), ("lambda", "api · parser\nresults · quota"),
                                     ("dynamodb", "tabla\n+ Streams"), ("lambda", "relay")])
service(530, 740, "notifications", [("lambda", "api"), ("lambda", "sender"),
                                    ("lambda", "live"), ("ssm", "secretos")], "webhooks y Pusher")

# El bus de eventos: una franja vertical con el icono de EventBridge encima
text(950, 194, "Amazon EventBridge", 13, "bold")
text(950, 210, "bus answertrail-<env>", 11, color=GREY)
icon("eventbridge", 950, 250, 48)
parts.append('<rect x="930" y="290" width="40" height="885" rx="6" fill="#fce4ef" '
             'stroke="#e7157b"/>')
parts.append('<text transform="rotate(-90 950 732)" x="950" y="736" font-size="12" '
             'font-weight="bold" letter-spacing="3" text-anchor="middle" fill="#b0084d">'
             'BUS DE EVENTOS</text>')
arrow((870, 305), (928, 305), both=True)
arrow((870, 440), (928, 440), both=True)
badge(900, 414, 2)
arrow((870, 630), (928, 630), both=True)
badge(900, 604, 4)
arrow((870, 820), (928, 820), both=True)

# answering, con su cola, y la IA fuera de AWS
arrow((970, 470), (1054, 470))
node("sqs", 1080, 470, "SQS + DLQ\npor consumidor", 48)
arrow((1106, 470), (1178, 470))
badge(1142, 446, 5)
parts.append(f'<rect x="1180" y="300" width="280" height="230" rx="8" fill="#fafbfb" '
             f'stroke="{SOFT}" stroke-dasharray="6 4"/>')
text(1194, 324, "answering", 14, "bold", "start")
text(1446, 324, "LangChain + LangGraph", 11, anchor="end", color=GREY)
node("lambda", 1250, 410, "indexer", 48)
node("lambda", 1390, 410, "answerer\ngrafo de LangGraph", 48)
arrow((1180, 360), (972, 360))
label_on_line(1076, 360, "publica")
node("external", 1730, 380, "Gemini\nembeddings y respuestas")
node("pinecone", 1730, 510, "Pinecone\nun namespace por empresa")
arrow((1460, 380), (1704, 380))
arrow((1460, 510), (1704, 510))
badge(1530, 356, 3)

# Las fases 2 a 4: más servicios colgados del mismo bus
service(1020, 560, "emails", [("sqs", "cola + DLQ"), ("lambda", "consumer"), ("lambda", "api\nla baja"),
                              ("dynamodb", "tabla"), ("ssm", "clave")], "correos · fase 2", w=440, h=150)
arrow((970, 635), (1018, 635))
badge(995, 611, 8)
node("external", 1730, 635, "Brevo\nenvía los correos")
arrow((1460, 635), (1704, 635))

service(1020, 730, "usage", [("sqs", "cola + DLQ"), ("lambda", "consumer"), ("lambda", "api"),
                             ("dynamodb", "tabla")], "cuotas y la saga del cupo · fase 3", w=440, h=150)
arrow((970, 805), (1018, 805), both=True)
badge(995, 781, 9)

service(1020, 900, "billing", [("lambda", "api\n+ webhook"), ("dynamodb", "tabla\n+ Streams"),
                               ("lambda", "relay"), ("ssm", "claves")], "pagos · fase 3", w=440, h=150)
arrow((1018, 975), (972, 975))
node("external", 1730, 975, "Stripe\nmodo test")
arrow((1460, 955), (1704, 955))
label_on_line(1582, 955, "Checkout y portal")
arrow((1704, 995), (1462, 995))
label_on_line(1582, 995, "webhook vía API Gateway")

service(1020, 1070, "audit", [("sqs", "cola + DLQ"), ("lambda", "consumer"), ("lambda", "api"),
                              ("dynamodb", "tabla\nTTL de un año")], "historial · fase 4", w=440, h=150)
arrow((970, 1145), (1018, 1145))
badge(995, 1121, 10)

# El webhook al sistema del cliente pasa por debajo del bus
node("client-system", 1730, 1250, "acme-webhooks\nsistema del cliente")
arrow((800, 900), (800, 1250), (1704, 1250))
label_on_line(1320, 1250, "webhook firmado al aprobar")
badge(860, 1226, 7)

# Avisos en vivo: notifications → Pusher → navegador
arrow((600, 900), (600, 962), (260, 962), (260, 890), (176, 890))
label_on_line(440, 962, "avance en vivo · canal privado por empresa")
badge(330, 938, 6)
arrow((150, 864), (150, 634))

# El flujo, paso a paso (los mismos números que el README)
parts.append('<rect x="40" y="1335" width="1820" height="275" rx="10" fill="#f8f9fa" '
             'stroke="#e1e4e8"/>')
text(64, 1365, "Flujo", 15, "bold", "start")
steps = [
    ("Login", "el navegador obtiene un token de Google y accounts responde con cookies HttpOnly "
              "(JWT de 15 min + refresh)."),
    ("Documento", "el PDF sube directo a S3; el extractor saca el texto por página y el relay lo "
                  "publica en el bus (outbox)."),
    ("Indexado", "answering/indexer crea los embeddings con Gemini y los guarda en Pinecone, en el "
                 "namespace de la empresa."),
    ("Cuestionario", "el parser lee el Excel; con cupo (paso 9), el relay publica un QuestionReceived "
                     "por pregunta."),
    ("Respuesta", "answerer usa LangGraph (buscar → evaluar → responder o revisar); questionnaires "
                  "guarda y suma al contador."),
    ("En vivo", "notifications/live envía el avance por Pusher, a un canal privado por empresa."),
    ("Aprobación", "notifications/sender firma el webhook y lo envía al sistema del cliente."),
    ("Correos", "emails escucha al equipo, los cuestionarios listos, el 80 % del cupo y los pagos, "
                "y envía por Brevo."),
    ("Cupo y pagos", "la saga: usage contesta QuotaReserved o QuotaRejected; billing habla con "
                     "Stripe y publica los cambios de plan."),
    ("Historial", "audit guarda cada evento que importa con quién lo hizo; Ajustes → Actividad lo "
                  "muestra."),
]
for i, (name, desc) in enumerate(steps):
    x = 64 if i < 5 else 990
    y = 1399 + (i % 5) * 34
    badge(x + 11, y - 4, i + 1, 11)
    parts.append(f'<text x="{x + 30}" y="{y}" font-size="13" fill="{INK}">'
                 f'<tspan font-weight="bold">{escape(name)}:</tspan> {escape(desc)}</text>')
text(64, 1572, "Cada consumidor tiene su propia cola SQS con DLQ. Las api de emails, usage, billing y "
     "audit cuelgan del mismo API Gateway (un prefijo por servicio), igual que las de la izquierda.",
     12, anchor="start", color=GREY)
text(64, 1590, "En LocalStack el authorizer no se ejecuta, así que cada API verifica el JWT con su "
     "guard.", 12, anchor="start", color=GREY)

# Montaje: cada icono se incrusta una vez y se reutiliza
symbols = "".join(
    f'<symbol id="i-{name}" viewBox="0 0 96 96"><image width="96" height="96" '
    f'href="data:image/png;base64,'
    f'{base64.b64encode((HERE / "icons" / f"{name}.png").read_bytes()).decode()}"/></symbol>'
    for name in sorted(used_icons)
)
svg = (
    f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}" '
    f'font-family="{FONT}">'
    f'<defs>{symbols}'
    f'<marker id="head" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">'
    f'<path d="M0,0 L8,4 L0,8 z" fill="{GREY}"/></marker>'
    f'<marker id="tail" markerWidth="8" markerHeight="8" refX="1" refY="4" orient="auto">'
    f'<path d="M8,0 L0,4 L8,8 z" fill="{GREY}"/></marker>'
    f'</defs><rect width="{W}" height="{H}" fill="#ffffff"/>'
    + "".join(parts)
    + "</svg>"
)
(HERE / "architecture.svg").write_text(svg)
print(f"architecture.svg: {len(svg) // 1024} KB")
