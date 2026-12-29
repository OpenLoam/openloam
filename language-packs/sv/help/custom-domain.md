# Använd din egen domän

Din sajt kan ligga på din egen adress, till exempel www.dittnamn.se.

1. **Köp eller äg en domän** hos en domänförsäljare.
2. **Lägg till domänen hos den som driftar sajten.** Där ser du vilka DNS-poster du ska skapa (oftast en CNAME för www och en A-post för själva domänen). Skapa dem hos din domänförsäljare. Det kan ta från några minuter upp till ett dygn innan domänen fungerar.
3. **Vänta på det säkra certifikatet (https).** Det utfärdas normalt automatiskt när DNS-posterna är rätt. Sajten ska alltid köras med https.
4. **Tala om för plattformen vilken adress den har.** Öppna **Inställningar** i admin och fyll i **Webbplats-URL**. Mejlen använder den för sina länkar, så ett fel eller saknat värde ger fel länkar i mejlen. Webbplatskartan som hjälper sökmotorer att hitta dina sidor använder den också. Du kan skicka in den i Google Search Console: din adress följt av `/sitemap.xml`.
5. **Uppdatera övriga tjänster som känner till adressen**: inloggningstjänstens sajtadress och tillåtna omdirigeringsadresser (annars slutar länkarna för lösenordsåterställning fungera), Stripes webhook-adress om den innehåller den gamla adressen, och domänlistan hos din videotjänst så att videorna fortsätter spelas.
6. **Avsändaradress för mejl.** Skickar du från din egen domän behöver mejltjänsten få domänen verifierad med några DNS-poster innan mejlen levereras pålitligt.

Steg 2, 5 och 6 görs utanför admin. Har du inte åtkomst till dem, be den som driftar din plattform. Prova genom att öppna den nya adressen, logga in och skicka ett lösenordsåterställningsmejl till dig själv.
