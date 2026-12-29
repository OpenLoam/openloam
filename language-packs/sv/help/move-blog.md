# Flytta bloggen hit eller härifrån

Du kan ta med dig alla blogginlägg till en annan plattform, och flytta in inlägg från WordPress.

## Taggar och språk

Har sajten flera språk kan en tagg höra till ett av dem eller till alla språk. Det väljer du under **Blogg → Taggar**, när du lägger till en tagg eller med pennan bredvid den.

- När du skriver ett inlägg får du välja bland taggarna för inläggets språk och dem för alla språk.
- Besökarna ser en tagg i bloggens filter bara om den hör till deras språk, eller till alla, och minst ett inlägg där har den.
- Byter du språk på ett inlägg eller en tagg ligger redan valda taggar kvar på inlägget. De märks med sitt språk i inläggsformuläret.
- Två taggar kan inte ha samma namn, inte ens på olika språk. Använd en tagg och sätt den till **Alla språk**.
- Byter du namn på en tagg ändras inte dess adress, så länkar till den fungerar fortfarande.

## Exportera

Under **Blogg** väljer du **Exportera blogg** och ett format:

- **WordPress (WXR)**: standardformatet för bloggar. Läses av WordPress (Verktyg → Importera) och av andra plattformar som har import från WordPress. Bilderna ligger kvar som länkar till den här sajten, så låt sajten vara kvar tills den nya plattformen har hämtat dem.
- **Markdown (zip)**: en textfil per inlägg med titel, datum, taggar och språk överst, plus alla bilder. Passar sajtbyggare som Hugo, Jekyll och Astro.

Alla inlägg följer med: publicerade, utkast och schemalagda. Kommentarer från en tidigare blogg följer med i WordPress-filen, men inte i Markdown-zippen. Kommentarer du har stängt av finns också i filen: de förblir dolda om du importerar den till en annan sajt av det här slaget, men WordPress visar dem. Inte med: Discord-trådar, valet "Visa på startsidan", omslagsbildens fokuspunkt och schemalagd avpublicering.

## Importera från WordPress

1. Exportera i WordPress: **Verktyg → Exportera → Inlägg** (eller Allt innehåll). Du får en .xml-fil.
2. Vill du ha med bilderna: packa mappen `wp-content/uploads` som en zip. På WordPress.com finns **Exportera mediebibliotek**.
3. Under **Blogg** väljer du **Importera från WordPress**, väljer .xml-filen och, om du har den, zippen med bilder.
4. Välj inläggens språk och kontrollera förhandsvisningen. Där ser du hur många inlägg som importeras, vilka som redan finns och vad som inte följer med.

Så fungerar importen:

- Inläggen blir **utkast** om du inte kryssar i **Behåll publiceringsstatus**. Ett utkast behåller sitt ursprungliga datum när du publicerar det.
- Inlägg med **lösenord** i WordPress blir alltid utkast, eftersom inlägg här inte kan ha lösenord. Förhandsvisningen visar vilka de är.
- Befintliga inlägg skrivs aldrig över. Är adressen upptagen får det nya inlägget en siffra på slutet. Ett inlägg med samma titel och adress som ett som redan finns hoppas över, så du kan köra importen igen.
- Bara blogginlägg importeras, inte sidor som "Om mig". Kategorier och taggar blir taggar. Nya taggar hör till det språk du valde för importen; en tagg som du redan har behåller sitt språk. Hör den till ett annat språk får du ett meddelande med dess namn och kan sätta den till **Alla språk**.
- Bilder hämtas aldrig från den gamla sajten. Bilder som inte finns i zippen tas bort ur inläggen.
- Författarnamn följer med och visas på inläggen (inga konton skapas). Den som använder en gammal adress skickas vidare till inlägget här.
- Godkända kommentarer följer med, men inte till inlägg som redan finns här.

## Kommentarer från den tidigare bloggen

Importerade kommentarer visas under inlägget, bara för läsning. Namn, e-postadresser och andra uppgifter om dem som skrev läses aldrig in: varje kommentar visas som "Läsare" eller "Författaren", med datum. Ett namn kan ändå nämnas i själva texten.

- **Sök och radera:** under **Blogg** väljer du **Gamla kommentarer**. Använd det om någon ber dig ta bort det hen har skrivit.
- **Stäng av för hela bloggen:** kryssrutan överst i **Gamla kommentarer**.
- **Stäng av för ett inlägg:** öppna inlägget och använd **Visa kommentarer från den tidigare bloggen**.

Avstängda kommentarer syns bara för dig som admin.
