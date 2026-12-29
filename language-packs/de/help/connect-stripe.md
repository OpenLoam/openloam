# Stripe verbinden

Stripe wickelt Kartenzahlungen für Kurse, Leistungen und Events ab. Ohne Stripe kannst du trotzdem kostenlose Kurse und Events anbieten.

1. Erstelle ein Konto bei Stripe und vervollständige dort die Angaben zu Identität und Bankverbindung. Beginne im Testmodus, dann kannst du einen Kauf ohne echtes Geld ausprobieren.
2. Die Plattform braucht zwei Dinge aus deinem Stripe-Konto: einen geheimen Schlüssel und einen Signaturschlüssel für einen Webhook. Beide sind geheim und werden nie im Adminbereich eingegeben. Wer deine Plattform installiert hat oder hostet, richtet sie auf dem Server ein. Gib diese Aufgabe dorthin weiter oder frag den Support.
3. Erstelle in Stripe einen Webhook, der auf die Zahlungsadresse deiner Plattform zeigt. Die Adresse bekommst du von der Person, die sie hostet.
4. Öffne im Adminbereich **Verbindungen**. Die Karte „Integrationen“ zeigt, was eingerichtet ist. Bei Stripe steht „Auf dem Server zu prüfen“, weil der Browser die Schlüssel nicht sehen kann.
5. Mach einen Testkauf mit einer der Testkarten von Stripe, bevor du zu den Live-Schlüsseln wechselst.

## Steuer

Im Tab **Zahlungen** legst du im Abschnitt **Zahlungseinstellungen** dein Steuerprofil fest: Land, Satz, Name (zum Beispiel MwSt.), ob Preise die Steuer enthalten und ob du steuerlich registriert bist. Am einfachsten sind Preise inklusive Steuer. Dann ist der Preis der Gesamtbetrag.

Wenn du die Steuer von Stripe Tax berechnen lässt, muss es in deinem Stripe-Konto aktiviert sein und kostet pro Zahlung extra. Preise ohne Steuer erfordern außerdem Steuerregistrierungen in Stripe.

## Wenn du noch nichts verkaufen möchtest

Du kannst das Zahlungsmodul unter **Einstellungen** → Module ausschalten. Der Tab „Zahlungen“ mit dem Steuerprofil ist dann ausgeblendet. Kostenpflichtige Inhalte bleiben sichtbar, aber ohne Preise und Kaufbuttons und stattdessen mit einem Kontaktbutton. Wer schon gekauft hat, behält den Zugang.

Erstattungen machst du im Tab **Zahlungen**. Sie laufen über Stripe und können nicht rückgängig gemacht werden.
