# Koppla en AI-assistent

Du kan låta din egen AI-assistent, till exempel Claude, läsa innehållet på din sajt, föreslå en design, lämna utkast till blogginlägg och sidor och föreslå ändringar av dem du redan har. Du använder ditt eget konto hos AI-tjänsten. Inget är kopplat förrän du skapar en nyckel.

## Skapa en nyckel

1. Öppna **Kopplingar** → **AI-assistenter** → **Skapa en nyckel**.
2. Ge nyckeln ett namn, så att du kommer ihåg vem eller vad som använder den.
3. Välj vad assistenten får göra i varje del: kurser, blogg, sidor och design. Alla delar börjar på **Ingen åtkomst**.
4. Välj hur länge nyckeln gäller, högst ett år.
5. Skapa nyckeln och klistra in namnet, adressen och nyckeln i assistentens inställningar för connectors direkt. Nyckeln visas bara en gång.

Det föreslagna namnet är sajtens adress följd av MCP, till exempel `example.com MCP`, så att du känner igen kopplingen bland dina andra. `Authorization` är namnet på rubriken (header) som bär nyckeln, inte på kopplingen. En koppling som du redan har behåller sitt namn tills du ändrar det i assistenten.

En nyckel räcker till allt, men du kan skapa flera, till exempel en per person.

## Vad nivåerna betyder

- **Läsa** för blogg och sidor: publicerade inlägg och sidor.
- **Läsa** för kurser: beskrivningen, titlarna på moduler och lektioner, och texten i lektioner som är fria att förhandsvisa. Coachninglektioner kräver kryssrutan nedan. Olistade kurser är inte med.
- **Läsa** för design: färger, typsnitt och former.
- **Läsa och lämna utkast** för blogg och sidor: assistenten kan också skriva utkast och föreslå ändringar av inlägg och sidor som redan finns. Se nedan.
- **Läsa och lämna utkast** för design: assistenten kan också lämna förslag, som du provar och sparar under **Design**.

Innehåll som besökare inte kan se är inte med. Det gäller också en modul du har stängt av, och allt så länge sajten är stängd.

## Utkast till blogg och sidor

Ett utkast från assistenten syns aldrig för besökare. Det märks **AI-utkast** under **Blogg** eller **Sidor**, och **Från AI** ovanför blogglistan visar bara dem. Läs hela, kontrollera fakta, länkar och citat, och publicera det själv. **Publicera** i blogglistan öppnar utkastet först. Det går att välja till en kampanj när du har öppnat och sparat det, eftersom en kampanj publicerar sina inlägg av sig själv.

- Assistenten kan ändra ett utkast den har lämnat, tills du sparar, publicerar eller schemalägger det. Därefter är det ditt.
- Om du ber den ändra något du har skrivit, eller något som är eller har varit publicerat, föreslår den en ändring (se nedan) eller lämnar ett nytt utkast. Den rör aldrig originalet.
- En nyckel kan inte ändra utkast från en annan nyckel.
- Den skriver text och bygger sidor av de vanliga blocken. Den kan bara använda bilder som redan finns i ditt mediebibliotek. Namn på personer som citeras lägger du till själv.
- Den kan lägga in en film från YouTube, Vimeo eller Bunny Stream, på en sida eller överst i ett blogginlägg, om du ger den adressen. En privat Vimeo-länk går också bra. Andra adresser nekas.
- När du öppnar ett utkast med en film ser du högst upp vilken film det är. Filmer från Bunny och privata Vimeo-länkar får en varning: de kan höra till en betald kurs, och alla kan se dem när du har publicerat.
- Assistenten ser att det finns en film, men inte dess adress. Om den ändrar ett utkast med en film behöver du ge den adressen igen, annars försvinner filmen.
- En nyckel kan spara 60 gånger i timmen, och högst 100 orörda AI-utkast kan vänta samtidigt.

Under **Kopplingar** → **AI-assistenter** → **Vad assistenterna har ändrat** ser du vilken nyckel som har lämnat eller ändrat vilket utkast eller föreslagit en ändring, även efter att en nyckel har tagits bort.

För att bygga vidare på dina egna utkast måste assistenten få läsa dem: kryssa i rutan nedan.

## Föreslagna ändringar av inlägg och sidor som finns

Med **Läsa och lämna utkast** kan assistenten också föreslå en ändring av ett blogginlägg eller en sida som redan finns, oavsett vem som har skrivit. Inbyggda sidor som startsidan är med, men inte kampanjsidor. Besökarna ser ingen skillnad förrän du har använt förslaget och sparat.

1. **AI-förslag** markerar inlägget eller sidan under **Blogg** eller **Sidor**. Öppna med pennan.
2. Högst upp ser du assistentens egen förklaring och allt som är tillagt, ändrat, flyttat eller borttaget, och du kan förhandsgranska det. Länkar skrivs ut med sin adress, så kontrollera vart de går.
3. **Använd** lägger in förslaget i redigeraren. Inget är sparat än. Kontrollera det, ändra det du vill och spara eller publicera som vanligt, med samma kontroller som alltid. Förslaget tas bort när du sparar.
4. **Släng** raderar förslaget och lämnar sidan som den är.

- Om någon har ändrat sidan sedan förslaget gjordes får du veta det. Det som ser borttaget ut kan då vara nyare arbete som assistenten aldrig har sett.
- För en sida kan förslaget gälla ett språk som sidan inte finns på än. Välj **Granska förslaget** under **Sidor**. Sidan skapas på det språket när du sparar. För ett blogginlägg på ett annat språk lämnar assistenten ett nytt utkast.
- Assistenten kan inte ändra filmer, bilder i en text eller namn på personer som citeras. De behålls från originalet. Den kan flytta eller ta bort blocket eller citatet de hör till, och då får du en varning. Du får också en varning när orden i ett citat med ett namn eller foto har ändrats, och när en ändrad inställning skulle visa besökarna något som är sparat men dolt i dag, till exempel fler citat.
- Justering och färger i en text som assistenten har skrivit om försvinner. Du ser var.
- Ett nytt förslag för samma sida från samma nyckel ersätter det förra. Högst 50 förslag kan vänta samtidigt, och de räknas in i de 60 sparningarna i timmen.
- Om du raderar inlägget eller sidan raderas förslagen också.

## Opublicerat innehåll

Kryssa i **Får även läsa opublicerat innehåll** om assistenten ska hjälpa dig med sådant som inte är offentligt än: utkast, opublicerade och olistade kurser, framtida inlägg och alla lektioner, även de som dina deltagare betalar för. Rutan är av från början.

## Vart texten tar vägen

Det assistenten läser skickas till AI-tjänsten du har kopplat, och det företagets villkor gäller. Texterna skickas så som du har skrivit dem, så fundera på om de innehåller namn, citat eller länkar som inte ska delas.

Assistenten kommer inte åt deltagare, reflektioner, mejllistor, betalningar, priser eller inställningar. Den får inte bilagor, och inte heller kursens egna videoadresser, möteslänkar och quizsvar. Den kan inte publicera eller radera något, eller ändra något som besökare ser.

## Berätta för dina besökare

Om assistenten kan läsa innehåll på sajten: lägg till den här texten på din integritetssida och fyll i tjänsten och företaget. Den visas också när du skapar en nyckel.

> Vi använder [tjänst] från [företag] för att arbeta med sajtens innehåll. Den kan läsa texter som kurser, blogginlägg och sidor, och i vissa fall innehåll som inte är publicerat än. Den kan också skriva utkast till blogginlägg och sidor och föreslå ändringar av befintliga, som en person läser innan något publiceras. Den har inte tillgång till deltagaruppgifter, reflektioner, mejllistor eller betalningar. Om en text innehåller personuppgifter, till exempel ett namn i ett citat, kan tjänsten behandla dem.

## Ändra eller ta bort en nyckel

Listan visar vad varje nyckel får göra och när den senast användes. Pennan ändrar åtkomsten, och det gäller från assistentens nästa anrop. Papperskorgen tar bort nyckeln, och assistenten kan inte längre ansluta. Utkasten och förslagen den har lämnat blir kvar. Slutdatumet går inte att flytta: skapa en ny nyckel i stället.

Nycklar du skapat tidigare för designen fungerar som förut, med åtkomst bara till designen.
