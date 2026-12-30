# Skapa kurs och lektion

Gå till **Kurser** i admin och välj att lägga till en ny kurs.

1. Fyll i titel, en kort beskrivning och en bild. En ny kurs är opublicerad tills du slår på Publicerad.
2. Sätt pris eller markera kursen som gratis. Betalda kurser kräver att betalningar är påkopplade (se "Koppla Stripe").
3. Lägg till en **modul**. En modul är ett kapitel som samlar lektioner.
4. Lägg till **lektioner** i modulen. En lektion kan innehålla text, bilder, en videolänk och bilagor. Klistra in videolänken eller inbäddningskoden från din videotjänst.
5. Skapa en **omgång** (en kursomgång). Utan omgång kan ingen anmäla sig till kursen. Vill du bara ha en kurs som deltagarna går i egen takt använder du knappen för självstudieomgång. Se "Omgångar och drip".
6. När allt ser rätt ut publicerar du kursen.

Tips:

- Kryssa i **gratis förhandsvisning** på en lektion så kan alla, även den som inte är inloggad, öppna den från kurssidan. Ett bra sätt att visa hur kursen känns.
- Använd **Duplicera** på en kurs, modul eller lektion för att kopiera den som utgångspunkt. En kopierad kurs är opublicerad. En kopierad modul eller lektion hamnar direkt efter originalet och syns genast om kursen är publicerad. Webbinarietider, livelänkar och Discord-kanaler kopieras inte, och påminnelsemejlet är avstängt från början i en kopierad modul. Kopian använder samma bild- och bilagefiler som originalet, så ta inte bort filerna ur mediebiblioteket så länge någon av dem behöver dem.
- Betald video bör ligga hos en tjänst som kan begränsa uppspelningen till din egen domän. YouTube passar bara för öppet material.
- **Bilagor är inte låsta.** Bara den som kan öppna lektionen ser dem där, men alla som får länken till en fil kan öppna den utan att logga in, till exempel om en deltagare delar den. Bifoga inte filer som bara får vara tillgängliga för den som har köpt.

Se även: "Omgångar och drip", "Ta bort deltagare", "Exportera och importera kurs".

## Undertexter till trailern

En film med tal behöver undertexter, för den som inte hör och för den som ser filmen utan ljud.

- **Trailern ligger på en videotjänst** (Bunny, Vimeo eller YouTube): lägg till undertexterna där.
- **Trailern är en länk till en videofil:** ett fält för undertexter visas under länken. Välj en .vtt-fil (WebVTT) och dess språk, och spara kursen. Undertexterna är på från början, och besökarna kan stänga av dem i spelaren.

Undertexterna sparas med kursen och följer med när du exporterar eller duplicerar den. Byter du länken till en annan film väljer du en undertextfil för den. Visas inte fältet för en videofil behöver sajtens databas uppdateras först.

## Ta bort en kurs

En kurs som har köp eller fakturor kan inte tas bort, eftersom de är bokföringsunderlag som måste sparas. Det gäller även när köpet är återbetalt, fakturan är makulerad eller köparens konto är borttaget. Detsamma gäller tjänster och event med betalda anmälningar. Om någon har påbörjat en betalning som inte är klar kan du försöka igen nästa dag.

Gör så här i stället:

- **Avpublicera den:** redigera kursen och slå av **Publicerad**. Då är den stängd för alla utom administratörer och kursens utbildare, även för dem som har köpt den.
- **Sluta sälja den men låt deltagarna behålla sin åtkomst:** låt den vara publicerad, stäng omgångarna för anmälan och slå av **Visa i katalogen**.

En kurs utan köp går att ta bort, även när den har deltagare som gått med gratis. Då försvinner också deras anmälningar och framsteg. Ett event med bara gratisanmälningar går också att ta bort, och då försvinner anmälningarna. Ett event med betalda anmälningar kan du avpublicera i stället: då visas det inte längre, inte heller för dem som är anmälda, och inga påminnelser skickas. Eventuella återbetalningar gör du själv under **Betalningar**.

En enskild anmälan som hör till ett köp går inte heller att ta bort, inte ens om eventet har gjorts gratis: den visar vad betalningen gällde. Om någon inte kommer gör du en återbetalning under **Betalningar**. Då markeras anmälan som återbetald och platsen blir ledig. Om en betalning för anmälan har påbörjats men inte är klar kan du försöka igen nästa dag.

## Intyg när kursen är klar

I kursens inställningar väljer du **Kursintyg**:

- **När alla lektioner är klara**: deltagarna får det automatiskt. Coachinglektioner räknas bara för den som har köpt coaching.
- **När du markerar deltagaren som klar**: öppna **Användare**, välj kursen och tryck på intygsikonen på deltagarens rad.

Deltagarna laddar ner det som PDF från kurssidan. Det har också en adress där vem som helst kan kontrollera att det är giltigt. Den sidan visar bara namnet, kursen och datumet.

Om digitala märken är påslagna på din sajt kan deltagarna också ladda ner intyget som ett **digitalt märke** (Open Badges 3.0) och lägga till det i sin LinkedIn-profil. Andra tjänster kan kontrollera att ett märke verkligen kommer från dig. Ett märke som redan är nedladdat går inte att kalla tillbaka om intyget dras in, men intygets egen sida visar alltid vad som gäller nu. Märken slås på av den som driver sajten, inte i admin.

Du ändrar texten under **Kursintyg**, nedanför kurslistan. Bara admin ser den. Utseendet följer din design. Om kursen återbetalas slutar intyget att gälla. Om du bara tar bort en deltagare fortsätter det att gälla. En kopia av en kurs börjar utan intyg.
