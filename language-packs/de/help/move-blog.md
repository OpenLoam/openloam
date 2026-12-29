# Mit dem Blog hierher oder woandershin umziehen

Du kannst alle deine Blogbeiträge auf eine andere Plattform mitnehmen und Beiträge aus WordPress hierher holen.

## Schlagwörter und Sprachen

Wenn deine Website mehrere Sprachen hat, kann ein Schlagwort zu einer davon oder zu allen Sprachen gehören. Das wählst du unter **Blog → Schlagwörter**, wenn du ein Schlagwort hinzufügst, oder mit dem Stift daneben.

- Wenn du einen Beitrag schreibst, werden dir die Schlagwörter seiner Sprache und die für alle Sprachen angeboten.
- Besucher sehen ein Schlagwort im Filter des Blogs nur, wenn es zu ihrer Sprache oder zu allen gehört und mindestens ein Beitrag in dieser Sprache es hat.
- Wenn du die Sprache eines Beitrags oder eines Schlagworts änderst, bleiben bereits gewählte Schlagwörter am Beitrag. Im Beitragsformular sind sie mit ihrer Sprache markiert.
- Zwei Schlagwörter können nicht denselben Namen haben, auch nicht in verschiedenen Sprachen. Verwende ein Schlagwort und stelle es auf **Alle Sprachen**.
- Wenn du ein Schlagwort umbenennst, ändert sich seine Adresse nicht. Links dorthin funktionieren also weiter.

## Exportieren

Wähle unter **Blog** die Option **Blog exportieren** und ein Format:

- **WordPress (WXR)**: das Standardformat für Blogs. Es wird von WordPress (Werkzeuge → Daten importieren) und anderen Plattformen gelesen, die WordPress-Importe unterstützen. Bilder bleiben Links zu dieser Website; lass sie also online, bis die neue Plattform die Bilder geholt hat.
- **Markdown (zip)**: eine Textdatei pro Beitrag mit Titel, Datum, Schlagwörtern und Sprache am Anfang, dazu alle Bilder. Funktioniert mit Website-Generatoren wie Hugo, Jekyll und Astro.

Alle Beiträge sind enthalten: veröffentlichte, Entwürfe und geplante. Kommentare aus einem früheren Blog sind in der WordPress-Datei enthalten, aber nicht in der Markdown-zip-Datei. Auch ausgeschaltete Kommentare sind in der Datei: Sie bleiben ausgeblendet, wenn du sie in eine andere Website dieser Art importierst, WordPress zeigt sie aber an. Nicht enthalten: Discord-Threads, die Einstellung „Auf der Startseite anzeigen“, der Fokuspunkt des Titelbilds und geplantes Abschalten.

## Aus WordPress importieren

1. Exportiere in WordPress: **Werkzeuge → Daten exportieren → Beiträge** (oder Alle Inhalte). Du bekommst eine .xml-Datei.
2. Um die Bilder mitzunehmen, packe den Ordner `wp-content/uploads` als zip-Datei. Bei WordPress.com gibt es **Medienbibliothek exportieren**.
3. Wähle unter **Blog** die Option **Aus WordPress importieren**, dann die .xml-Datei und, falls vorhanden, die zip-Datei mit den Bildern.
4. Wähle die Sprache der Beiträge und prüfe die Vorschau. Sie zeigt, wie viele Beiträge importiert werden, welche schon existieren und was weggelassen wird.

So funktioniert der Import:

- Beiträge werden zu **Entwürfen**, sofern du nicht **Veröffentlichungsstatus beibehalten** ankreuzt. Ein Entwurf behält sein ursprüngliches Datum, wenn du ihn veröffentlichst.
- Beiträge, die in WordPress ein **Passwort** haben, werden immer zu Entwürfen, weil Beiträge hier keines haben können. Die Vorschau nennt sie.
- Vorhandene Beiträge werden nie überschrieben. Ist eine Adresse vergeben, bekommt der neue Beitrag am Ende eine Zahl. Ein Beitrag mit demselben Titel und derselben Adresse wie ein vorhandener wird übersprungen; du kannst den Import also wiederholen.
- Es werden nur Blogbeiträge importiert, keine Seiten wie „Über mich“. Kategorien und Schlagwörter werden zu Schlagwörtern. Neue Schlagwörter gehören zu der Sprache, die du für den Import gewählt hast; ein Schlagwort, das du schon hast, behält seine Sprache. Gehört es zu einer anderen Sprache, bekommst du einen Hinweis mit seinem Namen und kannst es auf **Alle Sprachen** stellen.
- Bilder werden nie von der alten Website geholt. Bilder, die in der zip-Datei fehlen, werden aus den Beiträgen entfernt.
- Namen der Autorinnen und Autoren werden übernommen und bei den Beiträgen angezeigt (es werden keine Konten erstellt). Besucher, die eine alte Adresse verwenden, werden zum Beitrag hier weitergeleitet.
- Freigegebene Kommentare kommen mit, aber nicht die von Beiträgen, die es hier bereits gibt.

## Kommentare aus dem früheren Blog

Importierte Kommentare werden unter dem Beitrag angezeigt, nur zum Lesen. Namen, E-Mail-Adressen und andere Angaben zu den Personen, die sie geschrieben haben, werden nie eingelesen: Jeder Kommentar erscheint als „Leser“ oder „Autor“, mit seinem Datum. Im Text selbst kann trotzdem ein Name vorkommen.

- **Suchen und löschen:** Wähle unter **Blog** die Option **Alte Kommentare**. Nutze sie, wenn dich jemand bittet, seinen Kommentar zu entfernen.
- **Für den ganzen Blog ausschalten:** das Kontrollkästchen oben unter **Alte Kommentare**.
- **Für einen Beitrag ausschalten:** Öffne den Beitrag und nutze **Kommentare aus dem früheren Blog anzeigen**.

Ausgeschaltete Kommentare siehst nur du als Admin.
