"""Browser-Test mit nachgebauter Gemini-/Groq-API. Aufruf: python3 tests/e2e.py [ausgabeordner]"""
import json, sys, subprocess, time, os, socket
from datetime import datetime, timedelta
from urllib.parse import urlparse, parse_qs
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = sys.argv[1] if len(sys.argv) > 1 else '/tmp/tutor-shots'
os.makedirs(OUT, exist_ok=True)

LESSON = [
 {"t":"meta","title":"Die Muskelpumpe"},
 {"t":"step","say":"Schau dir zuerst eine Beinvene an. Sie liegt zwischen zwei Muskeln.","draw":[{"k":"text","x":30,"y":55,"s":"Muskelpumpe","size":40,"id":"title"},{"k":"curve","p":[[300,110],[290,250],[300,400],[290,540]],"c":"blue","id":"w1"},{"k":"curve","p":[[360,110],[350,250],[360,400],[350,540]],"c":"blue","id":"w2"},{"k":"label","x":440,"y":140,"s":"Vene","to":[355,160],"c":"blue"}]},
 {"t":"step","say":"Links und rechts liegen Skelettmuskeln. Wenn sie sich anspannen, werden sie dicker und drücken auf die Vene.","draw":[{"k":"circle","x":200,"y":330,"rx":60,"ry":150,"c":"red","fill":True,"id":"m1"},{"k":"circle","x":460,"y":330,"rx":60,"ry":150,"c":"red","fill":True,"id":"m2"},{"k":"arrow","p":[250,330,290,330],"c":"red"},{"k":"arrow","p":[410,330,370,330],"c":"red"},{"k":"label","x":560,"y":260,"s":"Muskel spannt an","to":[500,300],"c":"red"}]},
 {"t":"step","say":"In der Vene sitzen Klappen. Sie lassen das Blut nur Richtung Herz durch.","draw":[{"k":"poly","p":[[300,260],[325,235],[350,260]],"id":"k1"},{"k":"poly","p":[[300,450],[325,425],[350,450]],"id":"k2"},{"k":"arrow","p":[325,520,325,140],"c":"green","lw":4},{"k":"label","x":560,"y":470,"s":"Venenklappen","to":[340,445]},{"k":"text","x":560,"y":120,"s":"zum Herzen","c":"green"}]},
 {"t":"step","page":"new","say":"Zusammengefasst: Muskelarbeit pumpt das Blut zurück zum Herzen.","draw":[{"k":"box","x":40,"y":80,"w":200,"h":80,"s":"Muskel spannt an","c":"red"},{"k":"arrow","p":[240,120,300,120]},{"k":"box","x":300,"y":80,"w":200,"h":80,"s":"Vene wird gedrückt","c":"blue"},{"k":"arrow","p":[500,120,560,120]},{"k":"box","x":560,"y":80,"w":200,"h":80,"s":"Blut fließt zum Herzen","c":"green","id":"b3"},{"k":"ring","of":"b3"},{"k":"table","x":40,"y":240,"cols":["Bewegung","Folge"],"rows":[["Gehen","guter Rückfluss"],["langes Stehen","Blut staut sich"]],"cw":[300,360]},{"k":"mark","x":40,"y":400,"w":250,"h":34},{"k":"text","x":46,"y":428,"s":"Beine bewegen!","size":30,"bold":True}]},
 {"t":"notes","points":["Venen haben Klappen, die einen Rückfluss verhindern.","Kontrahierende Muskeln drücken die tiefen Venen zusammen."],"terms":[{"term":"Muskelpumpe","def":"Rückfluss des venösen Blutes durch Muskelkontraktion"}]},
 {"t":"quiz","q":[{"q":"Was verhindert den Rückfluss in den Beinvenen?","o":["Venenklappen","Arterien","Lymphknoten","Sehnen"],"a":0,"why":"Die Klappen schließen, sobald das Blut zurückfließen will."},{"q":"Wann arbeitet die Muskelpumpe am wenigsten?","o":["Beim Gehen","Beim Radfahren","Beim langen Stehen","Beim Treppensteigen"],"a":2,"why":"Ohne Muskelarbeit fehlt der Druck auf die Venen."}]},
 {"t":"cards","c":[{"q":"Wozu dienen die Venenklappen?","a":"Sie lassen das Blut nur Richtung Herz fließen."},{"q":"Was macht ein Muskel bei der Muskelpumpe mit der Vene?","a":"Er wird beim Anspannen dicker und drückt die Vene zusammen."}]},
 {"t":"end"},
]
LESSON_MAP = [
 {"t":"meta","title":"Das Schultergelenk","subject":"Anatomie"},
 {"t":"step","say":"Das Schultergelenk ist ein Kugelgelenk.","draw":[{"k":"text","x":40,"y":60,"s":"Schultergelenk","size":40}]},
 {"t":"map","center":"Schultergelenk","b":[{"s":"Knochen","i":["Humeruskopf","Cavitas glenoidalis"]},{"s":"Bänder","i":["Lig. coracohumerale"]},{"s":"Muskeln","i":["Rotatorenmanschette","M. deltoideus","M. biceps brachii"]},{"s":"Bewegungen","i":["Abduktion","Rotation"]},{"s":"Stabilität","i":["muskulär geführt"]}]},
 {"t":"notes","points":["Kugelgelenk mit großer Beweglichkeit."],"terms":[{"term":"Cavitas glenoidalis","def":"Gelenkpfanne"}]},
 {"t":"quiz","q":[{"q":"Welcher Gelenktyp ist das Schultergelenk?","o":["Kugelgelenk","Scharniergelenk"],"a":0,"why":"Es bewegt sich um drei Achsen."}]},
 {"t":"end"},
]
PLAN_TOPICS = [
 {"t":"topic","name":"Plexus brachialis","prio":3,"why":"in 3 von 4 Altklausuren"},
 {"t":"topic","name":"Rotatorenmanschette","prio":2,"why":"im Skript ausführlich"},
 {"t":"topic","name":"Oberarmmuskeln","prio":1,"why":"eher Randthema"},
 {"t":"end"},
]
FEY_START = [
 {"t":"meta","title":"Herzzyklus erklären"},
 {"t":"ask","page":"new","say":"Sie erklären mir jetzt bitte den Herzzyklus. Fangen Sie an.","draw":[{"k":"text","x":40,"y":60,"s":"Herzzyklus","size":40}]},
]
FEY_NEXT = [
 {"t":"step","say":"Die Systole haben Sie richtig beschrieben. Zu den Klappen fehlt mir etwas.","draw":[{"k":"text","x":40,"y":150,"s":"Systole: Kammern kontrahieren","size":28,"c":"green"},{"k":"text","x":40,"y":220,"s":"Lücke: Welche Klappen?","size":28,"c":"red","id":"gap1"}]},
 {"t":"ask","say":"Welche Klappen sind in der Austreibungsphase offen?","draw":[]},
]
FEY_END = [
 {"t":"step","page":"new","say":"Gut erklärt. Eine Lücke bleibt: In der Austreibungsphase sind die Taschenklappen offen.","draw":[{"k":"text","x":40,"y":60,"s":"Rückmeldung","size":40},{"k":"text","x":40,"y":150,"s":"gut: Systole","size":28,"c":"green"},{"k":"text","x":40,"y":220,"s":"Lücke: Taschenklappen","size":28,"c":"red"}]},
 {"t":"notes","points":["In der Austreibungsphase sind die Taschenklappen offen."],"terms":[]},
 {"t":"cards","c":[{"q":"Welche Klappen sind in der Austreibungsphase offen?","a":"Die Taschenklappen (Aorten- und Pulmonalklappe)."}]},
 {"t":"end"},
]
ANSWER = [
 {"t":"step","page":"new","say":"Gute Frage! Venen haben dünnere Wände als Arterien.","draw":[{"k":"text","x":40,"y":60,"s":"Arterie und Vene","size":36},{"k":"circle","x":200,"y":250,"r":80,"c":"red"},{"k":"circle","x":200,"y":250,"r":50,"c":"red"},{"k":"circle","x":500,"y":250,"r":80,"c":"blue"},{"k":"circle","x":500,"y":250,"r":70,"c":"blue"},{"k":"label","x":120,"y":400,"s":"dicke Wand","to":[200,320],"c":"red"},{"k":"label","x":440,"y":400,"s":"dünne Wand","to":[500,325],"c":"blue"}]},
 {"t":"end"},
]
HW_START = [
 {"t":"meta","title":"Herzzeitvolumen"},
 {"t":"step","say":"Gesucht ist das Herzzeitvolumen. Dafür brauchst du Herzfrequenz und Schlagvolumen.","draw":[{"k":"text","x":30,"y":60,"s":"HZV = HF × SV","size":36}]},
 {"t":"ask","say":"Was musst du mit den beiden Werten machen?","draw":[{"k":"text","x":30,"y":140,"s":"70/min ? 80 ml","size":30}]},
]
HW_NEXT = [
 {"t":"step","say":"Genau, multiplizieren! Das ergibt 5600 Milliliter pro Minute.","draw":[{"k":"text","x":30,"y":220,"s":"= 5,6 l/min","size":34,"c":"green"}]},
 {"t":"notes","points":["HZV = HF × SV"],"terms":[]},
 {"t":"quiz","q":[{"q":"HF 60, SV 70 ml. HZV?","o":["4,2 l/min","130 ml","7 l/min"],"a":0,"why":"60 × 70 ml"}]},
 {"t":"end"},
]
GEMINI_MODELS = {"models": [{"name": "models/" + n, "supportedGenerationMethods": ["generateContent"]} for n in ["gemini-3.7-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-image"]]}
GROQ_MODELS = {"data": [{"id": "openai/gpt-oss-120b"}, {"id": "whisper-large-v3"}]}

def sse_gemini(objs, split=40):
    text = "\n".join(json.dumps(o, ensure_ascii=False) for o in objs)
    parts = [text[i:i+split] for i in range(0, len(text), split)]
    return "".join("data: " + json.dumps({"candidates": [{"content": {"parts": [{"text": p}]}}]}) + "\n\n" for p in parts)

def sse_groq(objs):
    text = "\n".join(json.dumps(o, ensure_ascii=False) for o in objs)
    return "".join("data: " + json.dumps({"choices": [{"delta": {"content": text[i:i+50]}}]}) + "\n\n" for i in range(0, len(text), 50)) + "data: [DONE]\n\n"

def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p

PORT = free_port()
srv = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '-d', ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
# Zweiter Server, der Schriften 3 s verzögert ausliefert (langsames Netz beim ersten Start)
SLOW_PORT = free_port()
SLOW_SRV = r'''
import http.server, sys, time, functools
class H(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path.split('?')[0].endswith('.woff2'): time.sleep(3)
        return super().do_GET()
    def log_message(self, *a): pass
http.server.ThreadingHTTPServer(('127.0.0.1', int(sys.argv[1])), functools.partial(H, directory=sys.argv[2])).serve_forever()
'''
slow = subprocess.Popen([sys.executable, '-c', SLOW_SRV, str(SLOW_PORT), ROOT], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(0.8)
BASE = f'http://127.0.0.1:{PORT}/'
problems, log = [], []
def check(cond, msg):
    line = ('OK ' if cond else 'FEHLER ') + msg
    (log if cond else problems).append(line)
    if not cond: print(line, flush=True)

calls = {"gemini_stream": 0, "groq_stream": 0}
mode = {"quota": False}

def handle_gemini(route):
    req = route.request
    if req.method == 'GET':
        return route.fulfill(status=200, content_type='application/json', body=json.dumps(GEMINI_MODELS))
    calls["gemini_stream"] += 1
    if mode["quota"]:
        return route.fulfill(status=429, content_type='application/json', body=json.dumps({"error": {"code": 429, "status": "RESOURCE_EXHAUSTED", "message": "Quota exceeded",
            "details": [{"@type": "type.googleapis.com/google.rpc.QuotaFailure", "violations": [{"quotaId": mode.get("quotaId", "GenerateRequestsPerDayPerProjectPerModel-FreeTier")}]}, {"@type": "type.googleapis.com/google.rpc.RetryInfo", "retryDelay": "21s"}]}}))
    body = req.post_data or ''
    calls.setdefault("bodies", []).append(body)
    if 'PROSA' in body:
        return route.fulfill(status=200, headers={'content-type': 'text/event-stream'}, body="data: " + json.dumps({"candidates": [{"content": {"parts": [{"text": "Das ist eine Antwort ganz ohne Tafelformat."}]}}]}) + "\n\n")
    if 'Bestimme aus den Unterlagen' in body:
        if 'Fehlertest' in body:
            return route.fulfill(status=503, content_type='application/json', body=json.dumps({"error": {"code": 503, "status": "UNAVAILABLE", "message": "The model is overloaded."}}))
        return route.fulfill(status=200, headers={'content-type': 'text/event-stream'}, body=sse_gemini(PLAN_TOPICS))
    if '"fileUri":"https://www.youtube.com/watch?v=xxxxxxxxxxx"' in body:
        return route.fulfill(status=403, content_type='application/json', body=json.dumps({"error": {"code": 403, "status": "PERMISSION_DENIED", "message": "The caller does not have permission"}}))
    if 'Schultergelenk' in body:
        return route.fulfill(status=200, headers={'content-type': 'text/event-stream'}, body=sse_gemini(LESSON_MAP))
    if 'Ich möchte dir dieses Thema erklären' in body:
        objs = FEY_END if 'Ich bin fertig mit meiner Erklärung' in body else FEY_NEXT if 'Meine Antwort' in body else FEY_START
    elif 'Meine Antwort' in body: objs = HW_NEXT
    elif 'Zwischenfrage' in body or 'Im Quiz habe ich' in body: objs = ANSWER
    elif 'bei dieser Aufgabe' in body: objs = HW_START
    else: objs = LESSON
    route.fulfill(status=200, headers={'content-type': 'text/event-stream', 'access-control-allow-origin': '*'}, body=sse_gemini(objs))

def handle_groq(route):
    req = route.request
    if req.method == 'GET':
        return route.fulfill(status=200, content_type='application/json', body=json.dumps(GROQ_MODELS))
    calls["groq_stream"] += 1
    route.fulfill(status=200, headers={'content-type': 'text/event-stream'}, body=sse_groq(LESSON))

try:
    with sync_playwright() as p:
        b = p.chromium.launch()
        for scheme in ['light', 'dark']:
            ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, color_scheme=scheme, has_touch=True, is_mobile=True)
            page = ctx.new_page()
            errs = []
            page.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
            page.on('pageerror', lambda e: errs.append(str(e)))
            page.route('**/generativelanguage.googleapis.com/**', handle_gemini)
            page.route('**/api.groq.com/**', handle_groq)
            page.goto(BASE)
            page.wait_for_timeout(1800)
            page.screenshot(path=f'{OUT}/{scheme}-1-start.png')
            # Ohne Schlüssel: Einrichtung erscheint
            page.fill('#q', 'Wie funktioniert die Muskelpumpe?')
            page.click('#start')
            page.wait_for_selector('#setup[open]', timeout=3000)
            check(True, f'{scheme}: Einrichtung erscheint ohne Schlüssel')
            page.screenshot(path=f'{OUT}/{scheme}-2-setup.png')
            page.fill('#setupKey', 'TESTKEY')
            # schnell abspielen
            page.evaluate("localStorage.setItem('tutor.settings', JSON.stringify({voice:false, rate:1.5, speed:2}))")
            page.click('#setupSave')
            page.wait_for_selector('#lesson:not([hidden])', timeout=5000)
            page.wait_for_selector('.msg.tutor', timeout=8000)
            page.wait_for_timeout(1200)
            page.screenshot(path=f'{OUT}/{scheme}-3-lesson-step.png')
            page.wait_for_selector('.card.quiz', timeout=40000)
            n = page.locator('.msg.tutor').count()
            check(n == 4, f'{scheme}: 4 Erklärschritte im Verlauf (gefunden {n})')
            check(page.locator('#lTitle').inner_text() == 'Die Muskelpumpe', f'{scheme}: Titel aus meta')
            check(page.inner_text('#pgInfo') == 'Seite 2 von 2', f'{scheme}: zwei Tafelseiten ({page.inner_text("#pgInfo")})')
            texts = page.locator('.page:not([hidden]) text').count()
            check(texts >= 8, f'{scheme}: Text auf Seite 2 ({texts})')
            page.screenshot(path=f'{OUT}/{scheme}-4-end.png')
            page.click('#pgPrev'); page.wait_for_timeout(300)
            page.locator('#board').screenshot(path=f'{OUT}/{scheme}-5-board-p1.png')
            page.click('#pgNext'); page.wait_for_timeout(300)
            page.locator('#board').screenshot(path=f'{OUT}/{scheme}-6-board-p2.png')
            # Quiz: falsche Antwort, dann an der Tafel erklären lassen
            page.locator('.qitem').nth(0).locator('.opt').nth(1).click()
            check(page.locator('.qitem').nth(0).locator('.opt.wrong').count() == 1, f'{scheme}: falsche Antwort markiert')
            page.locator('.qitem').nth(0).locator('text=An der Tafel erklären').click()
            page.wait_for_function("() => document.getElementById('pgInfo').textContent === 'Seite 3 von 3'", timeout=15000)
            check(True, f'{scheme}: Quiz-Erklärung auf neuer Tafelseite')
            page.wait_for_timeout(2500)
            # Zwischenfrage
            page.fill('#r', 'Warum sind Venen anders gebaut?')
            page.press('#r', 'Enter')
            page.wait_for_function("() => document.getElementById('pgInfo').textContent === 'Seite 4 von 4'", timeout=15000)
            check(True, f'{scheme}: Zwischenfrage beantwortet')
            page.wait_for_timeout(3500)
            page.screenshot(path=f'{OUT}/{scheme}-7-question.png')
            # Neu laden: Lektion ist gespeichert
            page.wait_for_timeout(800)
            page.goto(BASE + '#/lektionen'); page.wait_for_timeout(800)
            check(page.locator('#allList .lesson-item').count() == 1, f'{scheme}: Lektion in der Liste')
            page.screenshot(path=f'{OUT}/{scheme}-8-list.png')
            page.locator('#allList .lesson-item').first.click()
            page.wait_for_selector('#lesson:not([hidden])')
            page.wait_for_timeout(600)
            check(page.inner_text('#pgInfo') == 'Seite 4 von 4', f'{scheme}: Tafel nach Neuladen ({page.inner_text("#pgInfo")})')
            check(page.locator('.card.quiz .opt.wrong').count() == 1, f'{scheme}: Quiz-Stand gespeichert')
            # Einstellungen
            page.click('#lMenuBtn'); page.wait_for_timeout(200)
            page.screenshot(path=f'{OUT}/{scheme}-9-menu.png')
            page.keyboard.press('Escape')
            page.goto(BASE + '#/'); page.wait_for_timeout(500)
            page.click('#toSettings'); page.wait_for_timeout(300)
            page.screenshot(path=f'{OUT}/{scheme}-10-settings.png')
            page.keyboard.press('Escape')
            check(not errs, f'{scheme}: keine Konsolenfehler {errs[:3]}')
            ctx.close()

        # Zwischenfrage mitten in der Lektion, danach geht es weiter
        ctx = b.new_context(viewport={'width': 390, 'height': 844})
        page = ctx.new_page()
        errs = []
        page.on('pageerror', lambda e: errs.append(str(e)))
        page.route('**/generativelanguage.googleapis.com/**', handle_gemini)
        page.goto(BASE)
        page.evaluate("localStorage.setItem('tutor.settings', JSON.stringify({geminiKey:'G', voice:false, rate:1.5, speed:2}))")
        page.reload(); page.wait_for_timeout(600)
        page.fill('#q', 'Muskelpumpe'); page.click('#start')
        page.wait_for_selector('.msg.tutor', timeout=8000)
        page.fill('#r', 'Was ist eine Vene?'); page.press('#r', 'Enter')
        page.wait_for_selector('.divider', timeout=20000)
        page.wait_for_selector('.card.quiz', timeout=40000)
        steps = page.locator('.msg.tutor').count()
        check(steps == 5, f'Unterbrechung: 4 Lektionsschritte + 1 Antwort ({steps})')
        check(page.inner_text('#pgInfo') == 'Seite 3 von 3', f'Unterbrechung: Antwort auf eigener Seite, Lektion danach weiter ({page.inner_text("#pgInfo")})')
        page.screenshot(path=f'{OUT}/interrupt.png')
        page.goto(BASE + '#/'); page.wait_for_timeout(300)
        page.fill('#q', 'Doppeltest'); page.dblclick('#start'); page.wait_for_timeout(1500)
        n_dbl = page.evaluate("""new Promise(r => { const q = indexedDB.open('tutor'); q.onsuccess = () => { const t = q.result.transaction('lessons').objectStore('lessons').getAll(); t.onsuccess = () => r(t.result.filter(l => l.prompt === 'Doppeltest').length); }; })""")
        check(n_dbl == 1, f'Doppeltippen startet nur eine Lektion ({n_dbl})')
        # Lektion wechseln, während die alte noch läuft: alte Tafel darf nicht überschrieben werden
        page.goto(BASE + '#/'); page.wait_for_timeout(300)
        page.fill('#q', 'Muskelpumpe Wechseltest'); page.click('#start')
        page.wait_for_selector('.msg.tutor', timeout=8000)
        page.evaluate("location.hash = '#/'"); page.wait_for_timeout(100)
        page.click('.mode[data-mode=homework]')
        page.fill('#q', 'Berechne das HZV, Wechseltest'); page.click('#start')
        page.wait_for_function("() => document.getElementById('r').placeholder === 'Deine Antwort …'", timeout=20000)
        page.wait_for_timeout(1500)
        boards = page.evaluate("""new Promise(r => { const q = indexedDB.open('tutor'); q.onsuccess = () => { const t = q.result.transaction('lessons').objectStore('lessons').getAll(); t.onsuccess = () => r(t.result.filter(l => /Wechseltest/.test(l.prompt)).map(l => ({ prompt: l.prompt, texts: (l.pages || []).flat().map(e => e.s || '').join(' ') }))); }; })""")
        a = next(x for x in boards if 'Muskelpumpe' in x['prompt'])
        bb = next(x for x in boards if 'HZV' in x['prompt'])
        check('HZV' not in a['texts'] and 'Muskelpumpe' in a['texts'], f'Wechsel: alte Lektion behält ihre Tafel ({a["texts"][:60]})')
        check('HZV' in bb['texts'], f'Wechsel: neue Lektion hat ihre Tafel ({bb["texts"][:60]})')
        # Hausaufgabe: Tutor wartet auf meine Antwort
        page.goto(BASE + '#/'); page.wait_for_timeout(400)
        page.click('.mode[data-mode=homework]')
        page.fill('#q', 'Berechne das HZV bei HF 70 und SV 80 ml'); page.click('#start')
        page.wait_for_function("() => (document.querySelector('.msg.me')||{}).textContent?.includes('HF 70 und SV') && document.querySelectorAll('.msg.tutor').length === 2 && document.getElementById('r').placeholder === 'Deine Antwort …'", timeout=20000)
        check(page.locator('.msg.tutor').count() == 2, 'Hausaufgabe: wartet nach der Frage')
        page.screenshot(path=f'{OUT}/homework-ask.png')
        page.fill('#r', 'multiplizieren'); page.press('#r', 'Enter')
        page.wait_for_selector('.card.quiz', timeout=20000)
        check('Meine Antwort: „multiplizieren“' in calls["bodies"][-1], 'Hausaufgabe: Antwort geht mit Verlauf an das Modell')
        check('Tutor: Gesucht ist das Herzzeitvolumen' in calls["bodies"][-1], 'Hausaufgabe: Verlauf enthält das Gesagte')
        page.fill('#r', 'PROSA bitte'); page.press('#r', 'Enter')
        page.wait_for_selector('text=Das ist eine Antwort ganz ohne Tafelformat.', timeout=10000)
        check(True, 'Antwort ohne Tafelformat wird als Text gezeigt')
        check(not errs, f'Unterbrechung/Hausaufgabe: keine Seitenfehler {errs[:3]}')
        ctx.close()

        # Große PDF (20 MB) über die Files-API, kleine PDF ohne lesbare Upload-Adresse direkt mitgeschickt
        up = {"start": 0, "bytes": 0, "expose": True}
        def handle_upload_start(route):
            if route.request.method != 'POST': return route.fulfill(status=204)
            up["start"] += 1
            h = {'access-control-allow-origin': '*', 'content-type': 'application/json'}
            if up["expose"]:
                h['x-goog-upload-url'] = 'https://generativelanguage.googleapis.com/upload/v1beta/files?upload_id=u1&upload_protocol=resumable'
                h['access-control-expose-headers'] = 'x-goog-upload-url'
            route.fulfill(status=200, headers=h, body='{}')
        def handle_upload_bytes(route):
            if route.request.method != 'POST': return route.fulfill(status=204, headers={'access-control-allow-origin': '*', 'access-control-allow-headers': '*'})
            up["bytes"] = len(route.request.post_data_buffer or b'')
            route.fulfill(status=200, headers={'access-control-allow-origin': '*', 'content-type': 'application/json'},
                          body=json.dumps({"file": {"name": "files/f1", "uri": "https://generativelanguage.googleapis.com/v1beta/files/f1", "mimeType": "application/pdf", "state": "ACTIVE", "expirationTime": "2099-01-01T00:00:00Z"}}))
        ctx = b.new_context(viewport={'width': 390, 'height': 844})
        page = ctx.new_page()
        errs = []
        page.on('pageerror', lambda e: errs.append(str(e)))
        # Wie bei Google: die Adresse für die Bytes liegt auf demselben Server (passt zur Schutzregel)
        page.route('**/upload/v1beta/files**', lambda r: handle_upload_bytes(r) if 'upload_id=' in r.request.url else handle_upload_start(r))
        page.route('**/generativelanguage.googleapis.com/v1beta/**', handle_gemini)
        page.goto(BASE)
        page.evaluate("localStorage.setItem('tutor.settings', JSON.stringify({geminiKey:'G', voice:false, rate:1.5, speed:2}))")
        page.reload(); page.wait_for_timeout(600)
        page.click('.mode[data-mode=exam]')
        big = b'%PDF-1.4\n' + b'0' * (20 * 1024 * 1024)
        page.set_input_files('#file', files=[{"name": "skript.pdf", "mimeType": "application/pdf", "buffer": big}])
        page.wait_for_selector('#files li', timeout=5000)
        check('20 MB' in page.inner_text('#files'), f'Große PDF wird angenommen ({page.inner_text("#files")})')
        page.fill('#q', 'Herzzyklus'); page.click('#start')
        page.wait_for_selector('.msg.tutor', timeout=30000)
        last = calls["bodies"][-1]
        check(up["start"] == 1 and up["bytes"] == len(big), f'PDF zu Google hochgeladen ({up["start"]}, {up["bytes"]} Bytes)')
        check('"fileData":{"mimeType":"application/pdf","fileUri":"https://generativelanguage.googleapis.com/v1beta/files/f1"}' in last, 'Anfrage verweist auf die hochgeladene Datei')
        check('inlineData' not in last, 'große PDF nicht direkt in der Anfrage')
        page.wait_for_selector('.card.quiz', timeout=40000)
        page.fill('#r', 'Was ist die Systole?'); page.press('#r', 'Enter')
        page.wait_for_function("() => document.querySelectorAll('.msg.tutor').length >= 5", timeout=20000)
        check(up["start"] == 1, 'Folgefrage lädt die Datei nicht nochmal hoch')
        n_blobs = page.evaluate("""new Promise(r => { const q = indexedDB.open('tutor'); q.onsuccess = () => { const t = q.result.transaction('blobs').objectStore('blobs').count(); t.onsuccess = () => r(t.result); }; })""")
        check(n_blobs == 1, f'Original-PDF auf dem Gerät gespeichert ({n_blobs})')
        # nach 48 Stunden: Datei abgelaufen -> wird aus dem Gerätespeicher neu hochgeladen
        page.evaluate("""(() => { const f = window.__tutorSession().l.first.files[0]; f.expires = '2000-01-01T00:00:00Z'; window.__tutorSession().blobCache.clear(); })()""")
        page.fill('#r', 'Und die Diastole?'); page.press('#r', 'Enter')
        page.wait_for_function("() => document.querySelectorAll('.msg.tutor').length >= 6", timeout=20000)
        check(up["start"] == 2, f'Abgelaufene Datei aus dem Gerätespeicher neu hochgeladen ({up["start"]})')
        page.evaluate("""(async () => { const s = window.__tutorSession(); const f = s.l.first.files[0]; delete f.uri; await Promise.all([s.prepareFiles(), s.prepareFiles()]); })()""")
        check(up["start"] == 3, f'Zwei Anfragen gleichzeitig: Datei nur einmal hochgeladen ({up["start"]})')
        # Plan B: Upload-Adresse nicht lesbar -> kleine PDF direkt mitschicken
        up["expose"] = False
        page.goto(BASE + '#/'); page.wait_for_timeout(400)
        small = b'%PDF-1.4\n' + b'1' * (1024 * 1024)
        page.set_input_files('#file', files=[{"name": "klein.pdf", "mimeType": "application/pdf", "buffer": small}])
        page.fill('#q', 'Kurz'); page.click('#start')
        page.wait_for_selector('.msg.tutor', timeout=30000)
        check('"inlineData":{"mimeType":"application/pdf"' in calls["bodies"][-1], 'Plan B: kleine PDF direkt in der Anfrage')
        check(not errs, f'Dateien: keine Seitenfehler {errs[:3]}')
        ctx.close()

        # Karteikarten: am Ende der Lektion gespeichert, ab morgen fällig, Wiederholung mit FSRS
        IDB_CARDS = """new Promise(r => { const q = indexedDB.open('tutor'); q.onsuccess = () => { const t = q.result.transaction('cards').objectStore('cards').getAll(); t.onsuccess = () => r(t.result); }; })"""
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, has_touch=True, is_mobile=True)
        page = ctx.new_page()
        errs = []
        page.on('pageerror', lambda e: errs.append(str(e)))
        page.on('dialog', lambda d: d.accept())
        page.route('**/generativelanguage.googleapis.com/**', handle_gemini)
        page.goto(BASE)
        page.evaluate("localStorage.setItem('tutor.settings', JSON.stringify({geminiKey:'G', voice:false, rate:1.5, speed:2}))")
        page.reload(); page.wait_for_timeout(600)
        check(page.is_hidden('#dueWrap'), 'Karten: ohne Karten kein Hinweis auf der Startseite')
        page.fill('#q', 'Muskelpumpe'); page.click('#start')
        page.wait_for_selector('text=Karteikarten gespeichert', timeout=40000)
        lesson_id = page.evaluate("location.hash.split('/')[2]")
        cs = page.evaluate(IDB_CARDS)
        check(len(cs) == 4 and sum(c['kind'] == 'mc' for c in cs) == 2, f'Karten: 2 Karteikarten + 2 Quizfragen gespeichert ({len(cs)})')
        check(all(c['lesson'] == lesson_id and c['src'] == 'lesson' for c in cs), 'Karten: gehören zur Lektion')
        page.screenshot(path=f'{OUT}/karten-gespeichert.png')
        page.evaluate("history.back()"); page.wait_for_timeout(200)
        page.goto(BASE + '#/'); page.wait_for_timeout(600)
        check(page.is_visible('#dueWrap') and 'alles wiederholt' in page.inner_text('#dueWrap') and '4 Karten' in page.inner_text('#dueWrap'), f'Karten: heute noch nichts fällig, morgen 4 ({page.inner_text("#dueWrap")})')
        # einen Tag vorspulen: alle Karten fällig
        page.evaluate("""new Promise(r => { const q = indexedDB.open('tutor'); q.onsuccess = () => { const st = q.result.transaction('cards', 'readwrite').objectStore('cards'); st.getAll().onsuccess = (e) => { for (const c of e.target.result) { c.fsrs.due = new Date(Date.now() - 3600e3).toISOString(); st.put(c); } st.transaction.oncomplete = r; }; }; })""")
        page.reload(); page.wait_for_timeout(700)
        check('4 Karteikarten' in page.inner_text('#dueWrap') and page.is_visible('#dueGo'), f'Karten: 4 fällig auf der Startseite ({page.inner_text("#dueWrap")})')
        page.screenshot(path=f'{OUT}/karten-start.png')
        page.click('#dueGo'); page.wait_for_selector('#review:not([hidden]) .rv-card')
        check(page.inner_text('#rvLeft') == 'noch 4', f'Karten: Zähler ({page.inner_text("#rvLeft")})')
        check(page.inner_text('.rv-q') == 'Wozu dienen die Venenklappen?', f'Karten: erste Karte ({page.inner_text(".rv-q")})')
        page.screenshot(path=f'{OUT}/karten-frage.png')
        page.click('text=Antwort zeigen')
        check(page.locator('.grade').count() == 4 and page.is_visible('.rv-a'), 'Karten: Antwort und vier Bewertungen')
        labels = page.locator('.grade span').all_inner_texts()
        check(labels[0].endswith('Min') and labels[3].endswith(('Tag', 'Tage')), f'Karten: Bewertungen zeigen, wann die Karte wiederkommt ({labels})')
        page.screenshot(path=f'{OUT}/karten-antwort.png')
        page.click('.grade.g-good')
        page.wait_for_function("() => document.querySelector('.rv-q')?.textContent.startsWith('Was macht')")
        page.click('text=Antwort zeigen'); page.keyboard.press('1')  # Taste 1 = Nochmal
        page.wait_for_selector('.rv-card .opt', timeout=3000)
        check(page.locator('.rv-card .opt').count() == 4, 'Karten: Quizfrage als Auswahl')
        page.locator('.rv-card .opt').nth(1).click()  # falsch
        check(page.locator('.rv-card .opt.wrong').count() == 1 and page.is_visible('text=Weiter'), 'Karten: falsche Wahl markiert, weiter mit Nochmal')
        page.screenshot(path=f'{OUT}/karten-quiz.png')
        page.click('text=Weiter'); page.wait_for_timeout(300)
        rounds = 0
        while not page.locator('.rv-end').count() and rounds < 12:
            rounds += 1
            if page.locator('.rv-card .opt').count():
                right = page.evaluate("(() => { const q = document.querySelector('.rv-q').textContent; return q.includes('Rückfluss') ? 0 : 2; })()")
                page.locator('.rv-card .opt').nth(right).click()
            else:
                page.click('text=Antwort zeigen')
            page.click('.grade.g-easy')
            page.wait_for_timeout(300)
        end = page.inner_text('.rv-end')
        check('Geschafft' in end and '4 Karten wiederholt, 2 davon gleich gewusst' in end, f'Karten: Abschluss mit Bilanz ({end[:90]})')
        cs = page.evaluate(IDB_CARDS)
        check(all(c['fsrs']['reps'] >= 1 for c in cs), 'Karten: alle bewertet und gespeichert')
        page.screenshot(path=f'{OUT}/karten-ende.png')
        page.click('.rv-end .primary'); page.wait_for_timeout(500)
        check('alles wiederholt' in page.inner_text('#dueWrap'), f'Karten: danach nichts mehr fällig ({page.inner_text("#dueWrap")})')
        # Üben zu einer Lektion aus dem Menü, Karte löschen, zurück zur Lektion
        page.goto(BASE + '#/l/' + lesson_id); page.wait_for_timeout(600)
        page.click('#lMenuBtn'); page.click('#lMenu button[value=cards]')
        page.wait_for_selector('#review:not([hidden]) .rv-card')
        check(page.inner_text('#rvTitle') == 'Die Muskelpumpe' and page.inner_text('#rvLeft') == 'noch 4', f'Lektion üben: alle 4 Karten der Lektion ({page.inner_text("#rvLeft")})')
        page.click('.rv-del'); page.wait_for_timeout(300)
        check(len(page.evaluate(IDB_CARDS)) == 3, 'Lektion üben: Karte gelöscht')
        page.click('#rvBack'); page.wait_for_selector('#lesson:not([hidden])')
        check(True, 'Lektion üben: zurück zur Lektion')
        page.click('#lMenuBtn'); page.click('#lMenu button[value=delete]'); page.wait_for_timeout(600)
        check(len(page.evaluate(IDB_CARDS)) == 0, 'Lektion löschen: ihre Karteikarten sind auch weg')
        check(page.is_hidden('#dueWrap'), 'Lektion löschen: Startseite ohne Kartenhinweis')

        # Erklär-Modus (Feynman): ich erkläre, der Prüfer fragt nach, Lücken werden Karteikarten
        page.click('.mode[data-mode=feynman]')
        check(page.is_visible('#audience') and page.inner_text('#start') == 'Los, ich erkläre', 'Erklären: Auswahl, wem ich es erkläre')
        page.click('[data-aud=pruefer]')
        check(page.get_attribute('[data-aud=pruefer]', 'aria-checked') == 'true', 'Erklären: Prüfer gewählt')
        page.screenshot(path=f'{OUT}/erklaeren-start.png')
        page.fill('#q', 'Herzzyklus'); page.click('#start')
        page.wait_for_function("() => document.getElementById('r').placeholder === 'Deine Erklärung …'", timeout=15000)
        check('strenger, aber fairer Prüfer' in calls["bodies"][-1] and 'erklärt DIR' in calls["bodies"][-1], 'Erklären: Rolle Prüfer im Auftrag ans Modell')
        check('Ich bin fertig' in page.inner_text('#quick') and 'Anders erklären' not in page.inner_text('#quick'), f'Erklären: eigene Schnellknöpfe ({page.inner_text("#quick")})')
        page.fill('#r', 'In der Systole ziehen sich die Kammern zusammen und pumpen Blut raus.'); page.press('#r', 'Enter')
        page.wait_for_function("() => document.querySelectorAll('.msg.tutor').length === 3 && document.getElementById('r').placeholder === 'Deine Erklärung …'", timeout=15000)
        red = page.evaluate("[...document.querySelectorAll('#board .page:not([hidden]) .el.c-red text')].map(t => t.textContent).join(' ')")
        check('Lücke' in red, f'Erklären: Lücke rot an der Tafel ({red})')
        page.screenshot(path=f'{OUT}/erklaeren-luecke.png')
        page.click('#quick [data-quick=done]')
        page.wait_for_selector('text=vor allem zu deinen Lücken', timeout=15000)
        check('Ich bin fertig mit meiner Erklärung' in calls["bodies"][-1], 'Erklären: „fertig“ geht ans Modell')
        fc = [c for c in page.evaluate(IDB_CARDS) if c['src'] == 'feynman']
        check(len(fc) == 1 and 'Taschenklappen' in fc[0]['a'], f'Erklären: Lücke als Karteikarte ({len(fc)})')
        page.screenshot(path=f'{OUT}/erklaeren-ende.png')
        check('Anders erklären' in page.inner_text('#quick') and 'Ich bin fertig' not in page.inner_text('#quick'), 'Erklären: nach der Rückmeldung wieder die üblichen Schnellknöpfe')
        check(not errs, f'Karten/Erklären: keine Seitenfehler {errs[:3]}')
        ctx.close()

        # Fächer, Mindmap, Aufnahmen und YouTube, Hörstunde, Prüfungsplan
        IDB_GET = lambda store: "new Promise(r => { const q = indexedDB.open('tutor'); q.onsuccess = () => { const t = q.result.transaction('%s').objectStore('%s').getAll(); t.onsuccess = () => r(t.result); }; })" % (store, store)
        up2 = {"types": []}
        CORS = {'access-control-allow-origin': '*', 'access-control-allow-headers': '*'}
        def up2_start(route):
            if route.request.method != 'POST': return route.fulfill(status=204, headers=CORS)
            ct = route.request.headers.get('x-goog-upload-header-content-type', '')
            up2["types"].append(ct)
            route.fulfill(status=200, headers={**CORS, 'content-type': 'application/json', 'access-control-expose-headers': 'x-goog-upload-url',
                'x-goog-upload-url': f'https://generativelanguage.googleapis.com/upload/v1beta/files?upload_id=u{len(up2["types"])}&ct={ct}'}, body='{}')
        def up2_bytes(route):
            if route.request.method != 'POST': return route.fulfill(status=204, headers=CORS)
            q = parse_qs(urlparse(route.request.url).query)
            ct = q.get('ct', ['application/pdf'])[0]; n = q.get('upload_id', ['u0'])[0]
            route.fulfill(status=200, headers={**CORS, 'content-type': 'application/json'}, body=json.dumps({"file": {"name": f"files/{n}", "uri": f"https://generativelanguage.googleapis.com/v1beta/files/{n}", "mimeType": ct, "state": "ACTIVE", "expirationTime": "2099-01-01T00:00:00Z"}}))
        ctx = b.new_context(viewport={'width': 1180, 'height': 820})
        page = ctx.new_page()
        errs = []
        page.on('pageerror', lambda e: errs.append(str(e)))
        page.on('dialog', lambda d: d.accept())
        page.route('**/upload/v1beta/files**', lambda r: up2_bytes(r) if 'upload_id=' in r.request.url else up2_start(r))
        page.route('**/generativelanguage.googleapis.com/v1beta/**', handle_gemini)
        page.goto(BASE)
        page.evaluate("localStorage.setItem('tutor.settings', JSON.stringify({geminiKey:'G', voice:false, rate:1.5, speed:2}))")
        page.reload(); page.wait_for_timeout(600)
        # Mindmap als letzte Seite, Fach vom Modell
        page.fill('#q', 'Wie ist das Schultergelenk aufgebaut?'); page.click('#start')
        page.wait_for_selector('.card.notes', timeout=40000)
        mm = page.evaluate("""() => { const els = [...document.querySelectorAll('#board .page:not([hidden]) g.el[data-id^="mm"]')];
          const r = els.filter((g) => !g.classList.contains('k-line')).map((g) => g.getBBox()); let bad = 0;
          for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) { const a = r[i], b = r[j];
            if (a.x < b.x + b.width - 1 && b.x < a.x + a.width - 1 && a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1) bad++; }
          return { n: els.length, bad, out: r.filter((b) => b.x < 0 || b.y < 0 || b.x + b.width > 800 || b.y + b.height > 600).length }; }""")
        check(mm['n'] >= 15 and mm['bad'] == 0 and mm['out'] == 0, f'Mindmap: eigene Seite, nichts überlappt, alles auf der Tafel ({mm})')
        page.screenshot(path=f'{OUT}/mindmap.png')
        page.click('#pgPrev'); page.click('text=Mindmap ansehen'); page.wait_for_timeout(300)
        check(page.locator('#board .page:not([hidden]) g.el[data-id="mmc"]').count() == 1, 'Mindmap: Knopf in den Notizen springt zur Mindmap')
        check(page.evaluate(IDB_GET('lessons'))[0].get('subject') == 'Anatomie', 'Fach: vom Modell übernommen')
        page.click('#lMenuBtn'); page.click('#lMenu button[value=subject]')
        page.fill('#subjInput', 'Physiologie'); page.click('#subjDlg button[value=ok]'); page.wait_for_timeout(500)
        check(page.evaluate(IDB_GET('lessons'))[0].get('subject') == 'Physiologie', 'Fach: im Lektionsmenü geändert')
        # Aufnahme (m4a vom iPhone) und YouTube-Link als Unterlagen
        page.goto(BASE + '#/'); page.wait_for_timeout(400)
        page.click('.mode[data-mode=exam]')
        page.set_input_files('#file', files=[{"name": "Vorlesung.m4a", "mimeType": "audio/x-m4a", "buffer": b'\x00' * 4000}])
        page.wait_for_selector('#files li')
        page.fill('#q', 'Fass das zusammen')
        page.evaluate("""() => { const q = document.getElementById('q'); q.value += ' https://youtu.be/dQw4w9WgXcQ?t=10';
          q.dispatchEvent(new InputEvent('input', { inputType: 'insertFromPaste', bubbles: true })); }""")
        check('YouTube-Video' in page.inner_text('#files') and 'youtu' not in page.input_value('#q'), 'YouTube-Link wird beim Einfügen zum Anhang')
        page.screenshot(path=f'{OUT}/unterlagen.png')
        page.click('#start'); page.wait_for_selector('.msg.tutor', timeout=30000)
        last = calls["bodies"][-1]
        check('audio/aac' in up2["types"], f'Aufnahme: als audio/aac hochgeladen ({up2["types"]})')
        check('"fileData":{"fileUri":"https://www.youtube.com/watch?v=dQw4w9WgXcQ"}' in last and '"mimeType":"audio/aac"' in last, 'Aufnahme und YouTube-Link gehen an Gemini')
        check('MEDIA_RESOLUTION_LOW' in last and 'bei Minute' in last, 'Video: geringe Auflösung, Stellen mit Minute')
        page.wait_for_selector('.card.quiz', timeout=30000)
        # privates YouTube-Video: Hinweis, weiter ohne Video, kein Modell gesperrt
        page.goto(BASE + '#/'); page.wait_for_timeout(300)
        page.fill('#q', 'https://www.youtube.com/watch?v=xxxxxxxxxxx erklär das'); page.click('#start')
        page.wait_for_selector('text=konnte das YouTube-Video nicht öffnen', timeout=20000)
        check(page.evaluate("JSON.parse(localStorage.getItem('tutor.router') || '{}').block") in (None, {}), 'Privates Video: kein Modell gesperrt')
        page.click('text=Ohne das Video weiter'); page.wait_for_selector('.msg.tutor', timeout=20000)
        check('watch?v=xxxxxxxxxxx"' not in calls["bodies"][-1], 'Privates Video: weiter ohne das Video')
        # Hörstunde: neue Lektion zum Anhören; Hörfassung ohne natürliche Stimme → live vorlesen
        page.goto(BASE + '#/'); page.wait_for_timeout(300)
        page.click('.mode[data-mode=topic]'); page.check('#listenNew')
        page.fill('#q', 'Muskelpumpe zum Anhören'); page.click('#start')
        page.wait_for_selector('text=Die Hörstunde ist fertig', timeout=40000)
        check('HÖRSTUNDE' in calls["bodies"][-1], 'Zum Anhören: Auftrag ohne Tafelbezug, ohne Wartefragen')
        page.click('.msg.sys button:has-text("Als Audio anhören")')
        page.wait_for_selector('#lsNoVoice:not([hidden])')
        check('Kerstin oder Thorsten' in page.inner_text('#lsNoVoiceText'), 'Hörfassung ohne natürliche Stimme: Hinweis')
        page.click('#lsLive'); page.wait_for_selector('#lsLiveNow:not([hidden])', timeout=5000)
        check(len(page.inner_text('#lsLiveNow')) > 5, 'Live vorlesen zeigt, was gerade gesprochen wird')
        page.click('#listenDlg button[value=close]'); page.wait_for_timeout(200)
        page.goto(BASE + '#/'); page.wait_for_timeout(300); page.uncheck('#listenNew')
        # Prüfungsplan
        page.click('#toPlan'); page.wait_for_selector('#plan:not([hidden])')
        check(page.is_visible('#planEmpty'), 'Plan: leere Ansicht mit Hinweis')
        page.click('#planNew')
        exam = (datetime.now() - timedelta(hours=4) + timedelta(days=10)).strftime('%Y-%m-%d')
        page.fill('#pdName', 'Anatomie-Klausur'); page.fill('#pdDate', exam); page.fill('#pdSubject', 'Anatomie')
        page.fill('#pdNotes', 'Schulter, Plexus brachialis')
        page.set_input_files('#pdFile', files=[{"name": "altklausur.pdf", "mimeType": "application/pdf", "buffer": b'%PDF-1.4\n' + b'0' * 3000}])
        page.wait_for_selector('#pdFiles li')
        page.screenshot(path=f'{OUT}/plan-neu.png')
        page.click('#pdGo')
        page.wait_for_selector('.plan-card .ps-today .plan-item', timeout=30000)
        pbody = [x for x in calls['bodies'] if 'Bestimme aus den Unterlagen' in x][-1]
        check('Anatomie-Klausur' in pbody and 'Schulter, Plexus brachialis' in pbody and '"mimeType":"application/pdf"' in pbody, 'Plan: Auftrag mit Stichworten und Altklausur an Gemini')
        first = page.inner_text('.plan-card .ps-today .plan-item >> nth=0')
        check('Plexus brachialis' in first, f'Plan: wichtigstes Thema zuerst ({first})')
        page.click('.plan-card summary:has-text("Ganzer Plan")'); page.click('.plan-card summary:has-text("Wahrscheinliche Themen")')
        check('Generalprobe' in page.inner_text('.pc-days') and 'in 3 von 4 Altklausuren' in page.inner_text('.pc-topics'), 'Plan: Generalprobe am Ende, Themen mit Begründung')
        page.screenshot(path=f'{OUT}/plan.png', full_page=True)
        page.click('#planBack'); page.wait_for_selector('#planWrap:not([hidden])')
        check('Anatomie-Klausur' in page.inner_text('#planWrap') and 'Plexus brachialis' in page.inner_text('#psToday'), 'Startseite: was heute im Plan dran ist')
        page.screenshot(path=f'{OUT}/plan-start.png')
        page.click('#psToday .plan-item >> nth=0')
        page.wait_for_selector('text=Im Prüfungsplan', timeout=40000)
        lb = [x for x in calls['bodies'] if 'Prüfungsplan für' in x][-1]
        check('Prüfungsplan für „Anatomie-Klausur“' in lb and 'files/u' in lb and up2["types"].count('application/pdf') == 1, 'Plan-Lektion: mit Altklausur, ohne erneutes Hochladen')
        pl = page.evaluate(IDB_GET('plans'))[0]
        done = [i for d in pl['days'] for i in d['items'] if i['done']]
        check(len(done) == 1 and done[0]['topic'] == 'Plexus brachialis' and done[0].get('lesson'), 'Plan: Sitzung nach der Lektion abgehakt')
        page.click('#lMenuBtn'); page.click('#lMenu button[value=delete]'); page.wait_for_timeout(500)
        fid = pl['files'][0]['id']
        kept = page.evaluate("new Promise(r => { const q = indexedDB.open('tutor'); q.onsuccess = () => { const t = q.result.transaction('blobs').objectStore('blobs').get('%s'); t.onsuccess = () => r(!!t.result); }; })" % fid)
        check(kept, 'Lektion löschen: Unterlagen des Plans bleiben')
        page.evaluate("""new Promise(r => { const q = indexedDB.open('tutor'); q.onsuccess = () => { const st = q.result.transaction('plans', 'readwrite').objectStore('plans');
          st.getAll().onsuccess = (e) => { const p = e.target.result[0]; const sh = (d) => new Date(Date.parse(d + 'T12:00:00Z') - 3 * 86400e3).toISOString().slice(0, 10);
            p.days.forEach((d) => { if (!d.items.some((i) => i.kind === 'exam')) d.date = sh(d.date); }); st.put(p); st.transaction.oncomplete = r; }; }; })""")
        page.goto(BASE + '#/plan'); page.wait_for_selector('.plan-card .ps-today')
        check(page.locator('text=Verpasstes neu verteilen').count() == 1 and ', von ' in page.inner_text('.plan-card'), 'Plan: verpasste Sitzungen markiert, Knopf zum Neuverteilen')
        page.click('text=Verpasstes neu verteilen'); page.wait_for_timeout(500)
        check(', von ' not in page.inner_text('.plan-card'), 'Plan: neu verteilt ab heute')
        # Gemini antwortet nicht: aus eigenen Stichworten planen
        page.click('#planAdd'); page.fill('#pdName', 'Fehlertest'); page.fill('#pdDate', exam); page.fill('#pdNotes', 'Herz\nKreislauf')
        page.click('#pdGo')
        page.wait_for_selector('.pc-error', timeout=30000)
        page.click('text=Nur mit meinen Stichworten planen'); page.wait_for_timeout(500)
        check(page.locator('.plan-card .ps-today').count() == 2 and 'Herz' in page.inner_text('#planList'), 'Plan ohne Gemini: aus den eigenen Stichworten')
        check(not errs, f'Neue Funktionen: keine Seitenfehler {errs[:3]}')
        ctx.close()

        # Wiedergabe: Weggewischtes bleibt weg
        ctx = b.new_context(viewport={'width': 600, 'height': 600})
        page = ctx.new_page()
        page.goto(BASE); page.wait_for_timeout(800)
        res = page.evaluate("""async () => {
          const { Board } = await import('./js/board.js');
          const host = document.createElement('div'); document.body.appendChild(host);
          const bd = new Board(host);
          const s1 = await bd.draw([{ k: 'text', id: 'alt', x: 40, y: 80, s: 'Alt' }], { animate: false });
          const s2 = await bd.draw([{ k: 'erase', ids: ['alt'] }, { k: 'text', x: 40, y: 160, s: 'Neu' }], { animate: false });
          bd.reset();
          await bd.draw(s1, { animate: false, plan: false });
          await bd.draw(s2, { animate: false, plan: false });
          return bd.page.els.map((e) => e.s);
        }""")
        check(res == ['Neu'], f'Wiedergabe ohne Weggewischtes ({res})')
        ctx.close()

        # Alte Datenbank (Version 2, ohne Übersicht): vorhandene Lektionen müssen nach dem Update weiter in der Liste stehen
        ctx = b.new_context(viewport={'width': 390, 'height': 844})
        page = ctx.new_page()
        page.goto(BASE + 'manifest.webmanifest')
        page.evaluate("""new Promise((res) => { const r = indexedDB.open('tutor', 2); r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('lessons', { keyPath: 'id' }).createIndex('updated', 'updated'); d.createObjectStore('blobs'); };
          r.onsuccess = () => { const t = r.result.transaction('lessons', 'readwrite'); t.objectStore('lessons').put({ id: 'alt1', title: 'Alte Lektion Plexus', mode: 'exam', updated: Date.now(), created: Date.now(), done: true, prompt: 'Plexus', first: { role: 'user', text: 'x', files: [] }, turns: [], script: [], pages: [[{ id: 'e1', k: 'text', c: 'ink', x: 40, y: 60, s: 'Plexus brachialis', size: 30, a: 'start' }]] }); t.oncomplete = () => { r.result.close(); res(); }; }; })""")
        page.goto(BASE); page.wait_for_timeout(1200)
        check('Alte Lektion Plexus' in page.inner_text('#recent'), f'Update: alte Lektion steht noch unter „Zuletzt“ ({page.inner_text("#recent")[:60]})')
        page.locator('#recent .lesson-item').first.click(); page.wait_for_timeout(700)
        check(page.locator('.page:not([hidden]) text').count() >= 1, 'Update: alte Lektion öffnet mit Tafel')
        ctx.close()

        # Fallback: Gemini erschöpft -> Groq
        mode["quota"] = True
        calls["gemini_stream"] = 0
        ctx = b.new_context(viewport={'width': 1280, 'height': 800})
        page = ctx.new_page()
        errs = []
        page.on('pageerror', lambda e: errs.append(str(e)))
        page.route('**/generativelanguage.googleapis.com/**', handle_gemini)
        page.route('**/api.groq.com/**', handle_groq)
        page.goto(BASE)
        page.evaluate("localStorage.setItem('tutor.settings', JSON.stringify({geminiKey:'G', groqKey:'Q', voice:false, rate:1.5, speed:2}))")
        page.reload(); page.wait_for_timeout(800)
        page.click('.mode[data-mode=exam]')
        page.fill('#q', 'Muskelpumpe')
        page.click('#start')
        page.wait_for_selector('.card.quiz', timeout=40000)
        check(calls["gemini_stream"] == 2 and calls["groq_stream"] == 1, f'Fallback: Gemini 2x 429, dann Groq ({calls["gemini_stream"]}, {calls["groq_stream"]})')
        page.screenshot(path=f'{OUT}/desktop-lesson.png')
        # Alles erschöpft: verständliche Meldung
        page.evaluate("localStorage.setItem('tutor.settings', JSON.stringify({geminiKey:'G', groqKey:'', voice:false}))")
        page.goto(BASE + '#/'); page.wait_for_timeout(500)
        page.fill('#q', 'Noch eine Frage'); page.click('#start')
        page.wait_for_selector('.msg.sys', timeout=8000)
        t = page.inner_text('.msg.sys')
        check('aufgebraucht' in t, f'Meldung bei erschöpftem Kontingent: {t[:90]}')
        page.wait_for_timeout(800)
        page.goto(BASE + '#/lektionen'); page.wait_for_timeout(600)
        item = page.locator('#allList .lesson-item', has_text='Noch eine Frage').first.inner_text()
        check('nicht fertig' in item, f'Gescheiterte Lektion gilt nicht als fertig ({item[:60]})')
        page.screenshot(path=f'{OUT}/desktop-quota.png')
        # Nur Minutengrenze: keine Tagessperre, Meldung mit Wartezeit
        mode["quotaId"] = "GenerateRequestsPerMinutePerProjectPerModel-FreeTier"
        page.evaluate("localStorage.removeItem('tutor.router')")
        page.goto(BASE + '#/'); page.wait_for_timeout(400)
        page.fill('#q', 'Minutentest'); page.click('#start')
        page.wait_for_selector('.msg.sys', timeout=8000)
        t = page.inner_text('.msg.sys')
        check('Sekunden' in t and 'aufgebraucht' not in t, f'Meldung bei Minutengrenze: {t[:90]}')
        blocks = page.evaluate("JSON.parse(localStorage.getItem('tutor.router')||'{}').block || {}")
        until = lambda v: __import__('datetime').datetime.fromisoformat((v if isinstance(v, str) else v['u']).replace('Z', '+00:00')).timestamp()
        check(all(until(v) - time.time() < 120 for v in blocks.values()), f'Minutengrenze sperrt nur kurz ({blocks})')
        check(not errs, f'Desktop: keine Seitenfehler {errs[:3]}')
        ctx.close()

        # Sicherheit und Schrift: Schutzregel (CSP) verletzt nichts, keine Anfragen an fremde Server,
        # und kommt die Handschrift spät, steht trotzdem nichts übereinander oder über dem Rand
        mode["quota"] = False
        FONT_LATE = [{"t":"meta","title":"Blutdruck"},{"t":"step","say":"Eins.","draw":[
            {"k":"box","x":40,"y":60,"w":170,"h":60,"s":"Barorezeptoren melden Blutdruck","id":"b1","size":26},
            {"k":"text","x":40,"y":220,"s":"Sympathikus erhöht Herzfrequenz und Kontraktilität","size":30,"id":"t1"},
            {"k":"text","x":420,"y":300,"s":"Gefäßwiderstand steigt","size":30,"id":"t2"},
            {"k":"text","x":40,"y":300,"s":"Vasokonstriktion der Arteriolen","size":30,"id":"t3"}]},{"t":"end"}]
        ctx = b.new_context(viewport={'width': 1180, 'height': 820})
        page = ctx.new_page()
        foreign, csp = [], []
        page.on('request', lambda r: foreign.append(r.url) if not r.url.startswith('http://127.0.0.1:') and 'googleapis.com/v1beta' not in r.url and 'googleapis.com/upload' not in r.url and 'api.groq.com' not in r.url and not r.url.startswith('data:') and not r.url.startswith('blob:') else None)
        page.on('console', lambda m: csp.append(m.text) if 'Content Security Policy' in m.text else None)
        def gem_font(route):
            if route.request.method == 'GET': return route.fulfill(status=200, content_type='application/json', body=json.dumps(GEMINI_MODELS))
            route.fulfill(status=200, headers={'content-type': 'text/event-stream'}, body=sse_gemini(FONT_LATE))
        page.route('**/generativelanguage.googleapis.com/**', gem_font)
        page.goto(BASE.replace(f':{PORT}/', f':{SLOW_PORT}/'), wait_until='commit')
        page.evaluate("localStorage.setItem('tutor.settings', JSON.stringify({geminiKey:'G', voice:false, speed:2}))")
        page.wait_for_selector('#q'); page.fill('#q', 'Blutdruck'); page.click('#start')
        page.wait_for_selector('#board .el.k-text', timeout=20000); page.wait_for_timeout(6000)
        bad = page.evaluate('''() => {
          const out = [];
          const items = [...document.querySelectorAll('#board .page:not([hidden]) .el')].map(g => { const ts = [...g.querySelectorAll('text')]; if (!ts.length) return null;
            let x1=1e9,y1=1e9,x2=-1e9,y2=-1e9; ts.forEach(t => { const b = t.getBBox(); x1=Math.min(x1,b.x); y1=Math.min(y1,b.y); x2=Math.max(x2,b.x+b.width); y2=Math.max(y2,b.y+b.height); });
            const r = g.classList.contains('k-box') ? g.querySelector('path.s').getBBox() : null;
            return { id: g.dataset.id, x1, y1, x2, y2, r }; }).filter(Boolean);
          for (const a of items) { if (a.x2 > 800) out.push(a.id + ' über den Rand'); if (a.r && a.x2 > a.r.x + a.r.width + 2) out.push(a.id + ' ragt aus dem Kasten'); }
          for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) { const a = items[i], c = items[j];
            if (Math.min(a.x2, c.x2) - Math.max(a.x1, c.x1) > 2 && Math.min(a.y2, c.y2) - Math.max(a.y1, c.y1) > 2) out.push(a.id + ' überlappt ' + c.id); }
          return out; }''')
        check(not bad, f'Späte Handschrift: nichts übereinander oder über den Rand {bad}')
        page.screenshot(path=f'{OUT}/font-late.png')
        # Sehr lange Textdatei: Hinweis statt stillem Kürzen
        page.goto(BASE.replace(f':{PORT}/', f':{SLOW_PORT}/') + '#/'); page.wait_for_timeout(400)
        page.set_input_files('#file', files=[{'name': 'skript.txt', 'mimeType': 'text/plain', 'buffer': ('Satz über die Niere. ' * 4000).encode()}])
        page.wait_for_timeout(400)
        check('nur den Anfang' in page.inner_text('#toast'), f'Lange Textdatei: Hinweis ({page.inner_text("#toast")[:80]})')
        check(not csp, f'Schutzregel (CSP) wird nirgends verletzt {csp[:2]}')
        check(not foreign, f'Keine Anfragen an fremde Server (z. B. Google Fonts) {foreign[:3]}')
        ctx.close()
        b.close()

        # Natürliche Stimme (Piper): laden, Probe hören, Lektion vorlesen, nach Neustart aus dem Speicher
        b = p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        ctx = b.new_context(viewport={'width': 1180, 'height': 820})
        page = ctx.new_page()
        csp, errs, voice_req = [], [], []
        page.add_init_script('''(() => { const AC = window.AudioContext; if (!AC) return; window.__played = [];
          const orig = AC.prototype.createBufferSource;
          AC.prototype.createBufferSource = function () { const s = orig.call(this); const st = s.start.bind(s);
            s.start = (...a) => { window.__played.push({ t: performance.now(), d: s.buffer ? s.buffer.duration : 0 }); return st(...a); }; return s; }; })()''')
        page.on('console', lambda m: csp.append(m.text) if 'Content Security Policy' in m.text else None)
        page.on('pageerror', lambda e: errs.append(str(e)))
        page.on('request', lambda r: voice_req.append(r.url) if '/voices/' in r.url or r.url.endswith('.data') else None)
        page.route('**/generativelanguage.googleapis.com/**', handle_gemini)
        page.goto(BASE)
        page.evaluate("localStorage.setItem('tutor.settings', JSON.stringify({geminiKey:'G', voice:true, rate:1.3, speed:2}))")
        page.reload(); page.wait_for_timeout(500)
        page.click('#toSettings'); page.wait_for_timeout(300)
        t0 = time.time()
        page.select_option('#sVoiceURI', 'piper:de_DE-kerstin-medium')
        page.wait_for_function("() => /bereit/.test(document.getElementById('voiceState').textContent)", timeout=120000)
        check(True, f'Stimme Kerstin geladen ({time.time() - t0:.1f} s, lokal)')
        page.screenshot(path=f'{OUT}/stimme-einstellungen.png')
        check(page.locator('#avaSettings svg').count() == 1, 'Einstellungen: Avatar neben der Stimmwahl')
        page.click('#voiceTry'); page.wait_for_function("() => window.__played.length > 0", timeout=20000)
        check(True, f'Probe hören spielt die natürliche Stimme ({page.evaluate("window.__played[0].d"):.1f} s Ton)')
        page.keyboard.press('Escape'); page.wait_for_timeout(300)
        page.evaluate("window.__played = []")
        page.evaluate('''window.__mouth = 0; window.__blink = 0; new MutationObserver((ms) => { for (const m of ms) {
          const c = m.target.getAttribute('class') || ''; const on = m.target.getAttribute('opacity') === '1';
          if (on && c === 'mouth-open') window.__mouth++; if (on && c === 'eye-closed') window.__blink++; } })
          .observe(document.body, { attributes: true, subtree: true, attributeFilter: ['opacity'] })''')
        page.fill('#q', 'Wie funktioniert die Muskelpumpe?'); page.click('#start')
        page.wait_for_selector('.card.quiz', timeout=90000)
        played = page.evaluate("window.__played")
        steps = page.locator('.msg.tutor').count()
        check(len(played) >= steps, f'Lektion mit natürlicher Stimme vorgelesen ({len(played)} Tonstücke für {steps} Schritte)')
        check(page.is_visible('#tutorHead') and page.inner_text('#avaName') == 'Kerstin', 'Lektion: Kerstin als Avatar oben im Gespräch')
        mouth, blink = page.evaluate("[window.__mouth, window.__blink]")
        check(mouth >= 4, f'Avatar bewegt beim Sprechen den Mund ({mouth}-mal auf)')
        check(blink >= 1, f'Avatar blinzelt ({blink}-mal)')
        page.screenshot(path=f'{OUT}/stimme-lektion.png')
        # Hörfassung als Audiodatei mit der echten Stimme
        page.click('.card.notes button:has-text("Als Audio anhören")')
        page.wait_for_selector('#lsPlay:not([hidden])', timeout=120000)
        info = page.evaluate("""() => new Promise((r) => { const a = document.getElementById('lsAudio');
          const go = () => r({ d: a.duration, src: a.src.slice(0, 5), dl: document.getElementById('lsSave').download, ms: navigator.mediaSession?.metadata?.title || '' });
          if (a.readyState >= 1) go(); else a.addEventListener('loadedmetadata', go, { once: true }); })""")
        check(info['src'] == 'blob:' and info['d'] > 10 and info['dl'].endswith('.wav'), f'Hörfassung: Audiodatei erstellt ({info})')
        check(info['ms'] == 'Die Muskelpumpe' and 'Kerstin' in page.inner_text('#lsInfo'), 'Hörfassung: Titel für den Sperrbildschirm, Stimme genannt')
        page.screenshot(path=f'{OUT}/hoerfassung.png')
        page.click('#listenDlg button[value=close]'); page.wait_for_timeout(300)
        t1 = time.time(); page.click('.card.notes button:has-text("Als Audio anhören")'); page.wait_for_selector('#lsPlay:not([hidden])', timeout=10000)
        check(time.time() - t1 < 4, f'Hörfassung: beim zweiten Mal aus dem Speicher ({time.time() - t1:.1f} s)')
        page.click('#listenDlg button[value=close]')
        # Neustart: Stimme kommt aus dem Gerätespeicher, nicht nochmal aus dem Netz
        voice_req.clear()
        page.goto(BASE + '#/'); page.wait_for_timeout(300)
        page.click('#toSettings')
        page.wait_for_function("() => /bereit/.test(document.getElementById('voiceState').textContent)", timeout=30000)
        check(not voice_req, f'Nach Neustart: Stimme aus dem Speicher, ohne Download ({voice_req[:2]})')
        check(not csp, f'Stimme: Schutzregel (CSP) nicht verletzt {csp[:2]}')
        check(not errs, f'Stimme: keine Seitenfehler {errs[:2]}')
        ctx.close()
        b.close()
finally:
    srv.terminate(); slow.terminate()

print('\n'.join(log))
print('\n'.join(problems) if problems else 'ALLES OK')
sys.exit(1 if problems else 0)
