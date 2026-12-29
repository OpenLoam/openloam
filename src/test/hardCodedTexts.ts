import ts from 'typescript';

/**
 * Finds texts for people that are written in the code instead of in the translation files.
 * Syntax only (no type information), so the whole of `src/` takes well under a second.
 */
export interface HardCodedText {
  line: number;
  text: string;
  /** Which rule found it. */
  rule: 'jsx' | 'attribute' | 'property' | 'message' | 'language choice' | 'swedish' | 'sentence';
}

/** Attributes and object fields whose value is shown or read aloud. */
const SHOWN = /^(aria-(label|description|placeholder|valuetext|roledescription)|placeholder|title|alt|label|text|message|description|subtitle|heading|tooltip|hint|caption|defaultValue|\w+(Label|Title|Text|Subtitle|Placeholder|Message|Heading|Description))$/;
/** Functions whose arguments are shown to the user. */
const MESSAGE = /^(toast(\.\w+)?|(window\.)?(alert|confirm|prompt)|set\w*(Error|Message|Msg|Status))$/;
/** Conditions that ask which language is used: `isEn ? 'Share' : 'Dela'` gives a third language the wrong text. */
const LANGUAGE = /\b(isEn|isSv|isEnglish|isSwedish|lang|language|sv|en|contentLang)\b/;
/** Strings in a condition, except the language codes: `key === 'lang'` does not ask for a language. */
const OTHER_STRINGS = /(['"`])(?!(?:sv|en)\1)[^'"`]*\1/g;
/** Swedish anywhere: its letters, or a word that is neither English nor an identifier. */
const SWEDISH = /[åäöÅÄÖ]|(?<![\w/.-])(och|inte|kunde|saknas|saknar|finns|eller|från|ogiltig\w*|visa|spara|avbryt|stäng|radera|laddar)(?![\w/-])/i;
/** Functions that compare with a text from somewhere else, such as an error message from the server. */
const COMPARES = /\.(includes|startsWith|endsWith|indexOf|test|match)$/;

/** Names are the same in every language. */
const NAMES = /\b(OpenLoam|GNU AGPL-3\.0|X \/ Twitter|LinkedIn|Facebook|Instagram|WhatsApp|Discord|YouTube|Vimeo|Bunny Stream|Spotify|Cal\.com|Calendly|Google (Maps|Analytics)|SoundCloud|Apple Podcasts|Zeeg|Stripe Connect|Cloudflare \(Turnstile\)|IMS Common Cartridge|Svenska|English|SEK|EUR|HTTP|px)\b/g;
/** Code, addresses and patterns: tags, entities, e-mail addresses, URLs and paths, `XXXXXX-XXXX`, locales. */
const CODE = /<[^>]*>|&\w+;|\S*@\S*|\b[a-z]+:\/\/\S*|(^|(?<=[\s…]))\/\S*|\b(?=[A-Z\d-]*[\d-])[A-Z\d-]{4,}\b|^[a-z]{2}-[A-Z]{2}$/g;

const HAS_WORD = /\p{L}{2,}/u;
const words = (value: string) => value.replace(NAMES, ' ').replace(CODE, ' ').trim();
const isText = (value: string) => HAS_WORD.test(words(value));
/** A single lower-case word or a dotted name in a field is an identifier, not a text. */
/** `pages.meta.langEn`, `sv`, `sv-SE`: a key, a language or a locale. */
const isCode = (value: string) => /^[\w-]+(\.[\w-]+)+$|^[a-z]{2}(-[A-Z]{2})?$/.test(value.trim());
const isWords = (value: string) => isText(value) && !isCode(value);
const isWording = (value: string) => isText(value) && /\s|^\P{L}*\p{Lu}|[^\x20-\x7e…]/u.test(words(value));
const isSentence = (value: string) => /^\P{L}*\p{Lu}\p{Ll}*,? \p{L}/u.test(words(value));

const { SyntaxKind: K } = ts;
const EITHER = [K.BarBarToken, K.QuestionQuestionToken, K.PlusToken];
const EQUALS = [K.EqualsEqualsToken, K.EqualsEqualsEqualsToken, K.ExclamationEqualsToken, K.ExclamationEqualsEqualsToken];

/** The literals an expression can result in: `a ? 'x' : b || 'y'` gives x and y. */
function literals(node: ts.Node): ts.Node[] {
  if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) return [node];
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) return literals(node.expression);
  if (ts.isConditionalExpression(node)) return [...literals(node.whenTrue), ...literals(node.whenFalse)];
  if (ts.isBinaryExpression(node)) {
    if (EITHER.includes(node.operatorToken.kind)) return [...literals(node.left), ...literals(node.right)];
    if (node.operatorToken.kind === K.AmpersandAmpersandToken) return literals(node.right);
  }
  return [];
}

/** The same for what is shown by an expression, including what its callbacks return and its lists hold. */
function shownLiterals(node: ts.Expression): { node: ts.Node; listed: boolean }[] {
  const out = literals(node).map((n) => ({ node: n, listed: false }));
  const visit = (n: ts.Node): void => {
    if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n) || ts.isJsxFragment(n)) return; // visited on their own
    if (ts.isArrowFunction(n) && !ts.isBlock(n.body)) out.push(...literals(n.body).map((l) => ({ node: l, listed: false })));
    else if (ts.isReturnStatement(n) && n.expression) out.push(...literals(n.expression).map((l) => ({ node: l, listed: false })));
    else if (ts.isArrayLiteralExpression(n)) out.push(...n.elements.flatMap(literals).map((l) => ({ node: l, listed: true })));
    ts.forEachChild(n, visit);
  };
  visit(node);
  return out;
}

/** Every string below a node: the values of `{ sv: { … }, en: { … } }`. */
function allLiterals(node: ts.Node): ts.Node[] {
  if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) return [node];
  if (ts.isPropertyAssignment(node)) return allLiterals(node.initializer);
  if (ts.isCallExpression(node)) return [];
  const out: ts.Node[] = [];
  ts.forEachChild(node, (n) => { out.push(...allLiterals(n)); });
  return out;
}
const keyOf = (p: ts.ObjectLiteralElementLike) => p.name?.getText().replace(/['"]/g, '');

const textOf = (node: ts.Node): string =>
  ts.isTemplateExpression(node) ? [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join('…')
    : ts.isStringLiteralLike(node) || ts.isJsxText(node) ? node.text : '';

export function findHardCodedTexts(fileName: string, code: string): HardCodedText[] {
  const file = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true, fileName.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found = new Map<number, HardCodedText>();
  const add = (node: ts.Node, rule: HardCodedText['rule'], test: (value: string) => boolean) => {
    const text = textOf(node).replace(/\s+/g, ' ').trim();
    const pos = node.getStart(file);
    if (!found.has(pos) && test(text)) found.set(pos, { line: file.getLineAndCharacterOfPosition(pos).line + 1, text, rule });
  };
  /** Things nobody reads on the site: types, logs, class names, code samples, the other side of a comparison. */
  const isIgnored = (node: ts.Node): boolean =>
    ts.isImportDeclaration(node) || ts.isTypeNode(node)
    || (ts.isJsxAttribute(node) && /^(className|class|style|d|variant)$/.test(node.name.getText(file)))
    || (ts.isJsxElement(node) && node.openingElement.tagName.getText(file) === 'code')
    || (ts.isCallExpression(node) && /^console\./.test(node.expression.getText(file)))
    || (ts.isStringLiteralLike(node) && (
      (ts.isBinaryExpression(node.parent) && EQUALS.includes(node.parent.operatorToken.kind))
      || (ts.isCallExpression(node.parent) && COMPARES.test(node.parent.expression.getText(file)))));

  const asksLanguage = (condition: ts.Expression) => LANGUAGE.test(condition.getText(file).replace(OTHER_STRINGS, ''));
  /** `<meta name="description" content={…}>`: read by search engines and shown when the page is shared. */
  const isSearchText = (node: ts.Node): node is ts.JsxAttribute =>
    ts.isJsxAttribute(node) && !!node.initializer && node.name.getText(file) === 'content'
    && /\b(name|property)="[\w:]*(title|description|alt|site_name)"/.test(node.parent.getText(file));
  /** What the two ways of `if (isEn) return 'x'; else return 'y';` give. */
  const returned = (node: ts.Node): ts.Node[] => {
    const out: ts.Node[] = [];
    ts.forEachChild(node, (n) => { out.push(...(ts.isReturnStatement(n) && n.expression ? literals(n.expression) : ts.isBlock(n) ? returned(n) : [])); });
    return out;
  };

  const visit = (node: ts.Node): void => {
    if (isIgnored(node)) return;
    if (ts.isJsxText(node)) add(node, 'jsx', isText);
    else if (ts.isJsxExpression(node) && node.expression && !ts.isJsxAttribute(node.parent)) {
      shownLiterals(node.expression).forEach((l) => add(l.node, 'jsx', l.listed ? isWording : isText));
    } else if (ts.isJsxAttribute(node) && node.initializer && SHOWN.test(node.name.getText(file))) {
      const value = ts.isJsxExpression(node.initializer) ? node.initializer.expression : node.initializer;
      if (value) literals(value).forEach((n) => add(n, 'attribute', isText));
    } else if (isSearchText(node)) {
      literals((node.initializer as ts.JsxExpression).expression ?? node.initializer!).forEach((n) => add(n, 'attribute', isText));
    } else if (ts.isPropertyAssignment(node) && SHOWN.test(node.name.getText(file).replace(/['"]/g, ''))) {
      literals(node.initializer).forEach((n) => add(n, 'property', isWording));
    } else if (ts.isCallExpression(node) && MESSAGE.test(node.expression.getText(file))) {
      node.arguments.flatMap(literals).forEach((n) => add(n, 'message', isWording));
    } else if (ts.isConditionalExpression(node) && asksLanguage(node.condition)) {
      literals(node).forEach((n) => add(n, 'language choice', isWords));
    } else if (ts.isIfStatement(node) && asksLanguage(node.expression)) {
      returned(node).forEach((n) => add(n, 'language choice', isWords));
    } else if (ts.isObjectLiteralExpression(node) && ['sv', 'en'].every((l) => node.properties.some((p) => keyOf(p) === l))) {
      allLiterals(node).forEach((n) => add(n, 'language choice', isWords));
    } else if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) {
      add(node, 'swedish', (value) => SWEDISH.test(value) && isText(value));
      // The message of an Error is technical and in English; what the user reads is chosen where it is caught.
      if (!(ts.isNewExpression(node.parent) && node.parent.expression.getText(file) === 'Error')) add(node, 'sentence', isSentence);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return [...found.values()];
}
