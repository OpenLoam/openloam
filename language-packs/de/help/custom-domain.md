# Eine eigene Domain verwenden

Deine Website kann unter deiner eigenen Adresse laufen, zum Beispiel www.deinname.de.

1. **Kaufe eine Domain oder nutze eine vorhandene** bei einem Domain-Registrar.
2. **Füge die Domain bei deinem Hosting-Anbieter hinzu.** Der Anbieter, der die Website hostet, zeigt dir, welche DNS-Einträge du brauchst (meist einen CNAME für www und einen A-Eintrag für die Domain ohne www). Erstelle sie bei deinem Registrar. Es kann Minuten bis zu einem Tag dauern, bis die Domain funktioniert.
3. **Warte auf das Sicherheitszertifikat (https).** Es wird normalerweise automatisch ausgestellt, sobald die DNS-Einträge stimmen. Die Website muss https verwenden.
4. **Teile der Plattform die neue Adresse mit.** Öffne im Adminbereich die **Einstellungen** und trage die **URL der Website** ein. E-Mails verwenden sie für ihre Links; ein falscher oder fehlender Wert führt also zu falschen Links in E-Mails. Auch die Sitemap, mit der Suchmaschinen deine Seiten finden, verwendet sie. Du kannst die Sitemap in der Google Search Console einreichen: deine Adresse, gefolgt von `/sitemap.xml`.
5. **Aktualisiere die anderen Dienste, die deine Adresse kennen**: die Adresse der Website und die erlaubten Weiterleitungsadressen beim Login-Dienst (sonst funktionieren Links zum Zurücksetzen des Passworts nicht), die Webhook-Adresse von Stripe, falls sie die alte Adresse enthält, und die Domainliste deines Videodienstes, damit Videos weiter abgespielt werden.
6. **Absenderadresse für E-Mails.** Wenn du von deiner eigenen Domain sendest, muss die Domain beim E-Mail-Dienst mit einigen DNS-Einträgen bestätigt werden, damit E-Mails zuverlässig ankommen.

Die Schritte 2, 5 und 6 erledigst du außerhalb des Adminbereichs. Wenn du keinen Zugriff darauf hast, frag die Person, die deine Plattform hostet. Zum Testen öffne die neue Adresse, logge dich ein und schick dir selbst eine E-Mail zum Zurücksetzen des Passworts.
