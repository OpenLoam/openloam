# Einen Kurs mit Lektionen erstellen

Öffne im Adminbereich **Kurse** und wähle **Neuer Kurs**.

1. Trage den Titel, eine kurze Beschreibung und ein Bild ein. Ein neuer Kurs ist unveröffentlicht, bis du „Veröffentlicht“ einschaltest.
2. Lege den Preis fest oder markiere den Kurs als kostenlos. Für kostenpflichtige Kurse müssen zuerst Zahlungen eingerichtet sein (siehe „Stripe verbinden“).
3. Füge ein **Modul** hinzu. Ein Modul ist ein Kapitel, das Lektionen zusammenfasst.
4. Füge dem Modul **Lektionen** hinzu. Eine Lektion kann Text, Bilder, einen Videolink und Anhänge enthalten. Füge den Videolink oder den Einbettungscode deines Videodienstes ein.
5. Erstelle einen **Durchgang** (eine Kursrunde). Ohne Durchgang kann sich niemand für den Kurs anmelden. Soll der Kurs nur im eigenen Tempo laufen, nutze den Button **Selbststudium-Durchgang erstellen**. Siehe „Durchgänge und Freischaltung“.
6. Wenn alles stimmt, veröffentliche den Kurs.

Tipps:

- Setze bei einer Lektion das Häkchen bei **Vorschau**, damit alle, auch nicht eingeloggte Besucher, sie von der Kursseite aus öffnen können. So zeigst du gut, wie der Kurs ist.
- Mit **Duplizieren** kopierst du einen Kurs, ein Modul oder eine Lektion als Ausgangspunkt. Ein kopierter Kurs ist unveröffentlicht. Ein kopiertes Modul oder eine kopierte Lektion steht direkt nach dem Original und ist sofort sichtbar, wenn der Kurs veröffentlicht ist. Webinarzeiten, Live-Links und Discord-Kanäle werden nicht kopiert, und die Erinnerungs-E-Mail eines kopierten Moduls ist zunächst ausgeschaltet. Die Kopie verwendet dieselben Bilder und Anhänge wie das Original. Lösche diese Dateien also nicht aus der Mediathek, solange eines von beiden sie braucht.
- Kostenpflichtige Videos sollten von einem Dienst kommen, der die Wiedergabe auf deine Domain beschränken kann. YouTube eignet sich nur für frei zugängliches Material.
- **Anhänge sind nicht geschützt.** Nur wer die Lektion öffnen kann, sieht sie dort. Wer aber den Link zu einer Datei bekommt, kann sie ohne Anmeldung öffnen, zum Beispiel wenn jemand aus dem Kurs ihn teilt. Hänge keine Dateien an, die nur nach einem Kauf zugänglich sein dürfen.

Siehe auch: „Durchgänge und Freischaltung“, „Teilnehmende entfernen“, „Einen Kurs exportieren und importieren“.

## Einen Kurs löschen

Ein Kurs mit Käufen oder Rechnungen kann nicht gelöscht werden, weil das Buchhaltungsunterlagen sind, die aufbewahrt werden müssen. Das gilt auch, wenn der Kauf erstattet, die Rechnung storniert oder das Konto der kaufenden Person gelöscht ist. Dasselbe gilt für Leistungen und für Events mit bezahlten Anmeldungen. Hat jemand eine Zahlung begonnen, die nicht abgeschlossen ist, versuch es am nächsten Tag noch einmal.

Mach stattdessen Folgendes:

- **Schalte ihn ab:** Bearbeite den Kurs und schalte **Veröffentlicht** aus. Er ist dann für alle außer Admins und der Kursleitung des Kurses geschlossen, auch für alle, die ihn gekauft haben.
- **Verkaufe ihn nicht mehr, aber lass Teilnehmenden den Zugang:** Lass ihn veröffentlicht, schließe die Anmeldung für seine Durchgänge und schalte **Im Katalog anzeigen** aus.

Ein Kurs ohne Käufe kann gelöscht werden, auch wenn er Teilnehmende hat, die kostenlos dabei sind. Ihre Anmeldungen und ihr Fortschritt werden dann mitgelöscht. Auch ein Event, das nur kostenlose Anmeldungen hat, kann gelöscht werden, und die Anmeldungen verschwinden mit ihm. Ein Event mit bezahlten Anmeldungen kannst du stattdessen abschalten: Es wird dann nicht mehr angezeigt, auch nicht den Angemeldeten, und es werden keine Erinnerungen gesendet. Erstattungen nimmst du bei Bedarf selbst unter **Zahlungen** vor.

Auch eine einzelne Anmeldung, die zu einem Kauf gehört, kann nicht entfernt werden, selbst wenn das Event inzwischen kostenlos ist: Sie zeigt, wofür bezahlt wurde. Wenn jemand nicht kommt, erstatte die Zahlung unter **Zahlungen**. Die Anmeldung wird dann als erstattet markiert und der Platz wird frei. Hat jemand für die Anmeldung eine Zahlung begonnen, die nicht abgeschlossen ist, versuch es am nächsten Tag noch einmal.

## Zertifikat nach Abschluss des Kurses

In den Einstellungen des Kurses wählst du **Kurszertifikat**:

- **Wenn alle Lektionen fertig sind**: Das Zertifikat wird automatisch ausgestellt. Coaching-Lektionen zählen nur für Personen, die Coaching gekauft haben.
- **Wenn du jemanden als fertig markierst**: Öffne **Benutzer**, wähle den Kurs und klicke in der Zeile der Person auf das Zertifikatssymbol.

Teilnehmende laden es auf der Kursseite als PDF herunter. Es hat auch eine Adresse, unter der alle prüfen können, ob es gültig ist. Diese Seite zeigt nur den Namen, den Kurs und das Datum.

Wenn digitale Badges für deine Website eingeschaltet sind, können Teilnehmende das Zertifikat auch als **digitalen Badge** (Open Badges 3.0) herunterladen und zu ihrem LinkedIn-Profil hinzufügen. Andere Dienste können prüfen, ob ein Badge wirklich von dir kommt. Ein bereits heruntergeladener Badge lässt sich nicht zurückholen, wenn das Zertifikat entzogen wird, aber die Seite des Zertifikats zeigt immer, was jetzt gilt. Badges schaltet ein, wer die Website betreibt, nicht du im Adminbereich.

Den Text änderst du unter **Kurszertifikate**, unterhalb der Kursliste. Nur Admins sehen diesen Bereich. Das Aussehen richtet sich nach deinem Design. Wird der Kurs erstattet, ist das Zertifikat nicht mehr gültig. Wenn du jemanden nur aus dem Kurs entfernst, bleibt es gültig. Eine Kopie eines Kurses beginnt ohne Zertifikate.
