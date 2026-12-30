# Language packs

English is built into the platform. Every other language is a pack: a folder here with texts only, no code.
A site contains only the packs it has installed (`languages.json` in the root of the repository).

```bash
npm run lang:list
npm run lang:add sv
npm run lang:remove sv
```

`lang:add` also takes the path to a downloaded pack folder (`npm run lang:add ./downloads/de`): the pack is
checked, copied here and installed. After adding or removing a language, commit the changed files and deploy
both the site and the edge functions. Removing a language takes away its interface texts, emails and help pages.
Courses, pages and other content written in it stay in the database.

## What is in a pack

| File | Content | English original |
|---|---|---|
| `meta.json` | format, language code, the language's own name, locale | – |
| `locales/*.json` | interface texts | `src/i18n/locales/en/` |
| `email.json` | texts in the emails the site sends | `supabase/functions/_shared/emailTexts.en.json` |
| `help/*.md` | help pages for admins | `docs/help/en/` |

## Translating into a new language

1. Create `language-packs/<code>/meta.json`, for example
   `{ "format": 1, "code": "de", "name": "Deutsch", "locale": "de-DE" }`. The code has two letters.
2. Copy the English files and translate the values. Never change the keys.
3. Keep placeholders such as `{{name}}` exactly as they are. They can be moved within the sentence.
4. Keep simple tags such as `<strong>`. Links and other HTML are not allowed.
5. Plurals: use the forms your language needs (`_one`, `_few`, `_many`, `_other`).
6. Run `npm run lang:check <code>`. It lists errors and how much is translated.

A pack does not have to be complete: a missing text or help page is shown in English.
`npm run lang:check -- <code> --complete` lists everything that is missing.

## What packs do not cover

- The legal texts (privacy policy, terms, accessibility statement) are built in, in Swedish and English. Other
  languages show the English version, unless the pack has its own: `locales/integritet.json`, `terms.json` and
  `accessibility.json`, with the same keys as in `src/i18n/locales/en/`. Such a file must be whole. **Have it read by
  someone who knows the language and the law before you install it.** None of the packs here has them yet.
- The emails from Supabase Auth (confirm the account, reset the password and so on) are in Swedish and English. Other
  languages get the English version.
- The text about the right of withdrawal on Stripe's payment page and in receipts is in Swedish and English.
- Content you write yourself can be in every language the site offers.
- Some error answers from the server have a Swedish text beside their code. The pages show the code's text in the
  visitor's language, so only someone who calls the server directly sees it.
