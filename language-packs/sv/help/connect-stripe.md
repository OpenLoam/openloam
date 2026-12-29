# Koppla Stripe

Stripe sköter kortbetalningar för kurser, tjänster och träffar. Utan Stripe kan du fortfarande driva gratis kurser och träffar.

1. Skapa ett konto hos Stripe och fyll i deras uppgifter om identitet och bankkonto. Börja i testläge så att du kan prova ett köp utan riktiga pengar.
2. Plattformen behöver två saker från ditt Stripe-konto: en hemlig nyckel och en signeringsnyckel för en webhook. De är hemliga och skrivs aldrig in i admin. De läggs in på servern av den som installerat eller driftar din plattform. Be dem göra det, eller kontakta supporten.
3. Skapa i Stripe en webhook som pekar på plattformens betalningsadress, enligt anvisning från den som driftar den.
4. Öppna **Kopplingar** i admin. Kortet Integrationer visar vad som är konfigurerat. Stripe visas som "Kontrolleras på servern" eftersom webbläsaren inte kan se nycklarna.
5. Prova ett testköp med ett av Stripes testkort innan du byter till skarpa nycklar.

## Skatt

Under fliken **Betalningar**, i avsnittet **Inställningar för betalningar**, anger du din skatteprofil: land, sats, namn (till exempel moms), om priserna är inklusive skatt och om du är skatteregistrerad. Enklast är priser inklusive skatt. Då är priset totalbeloppet.

Låter du Stripe Tax räkna skatten måste det vara aktiverat på ditt Stripe-konto och det kostar extra per betalning. Priser exklusive skatt kräver dessutom skatteregistreringar i Stripe.

## Vill du inte sälja än

Du kan stänga av betalningsmodulen under **Inställningar** → Moduler. Fliken Betalningar, med skatteprofilen, döljs då. Betalt innehåll syns då utan priser och köpknappar, med en Kontakta-knapp i stället. Den som redan köpt behåller sin åtkomst.

Återbetalningar görs under fliken **Betalningar**. De går via Stripe och kan inte ångras.
