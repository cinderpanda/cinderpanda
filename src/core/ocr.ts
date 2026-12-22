// Windows' built-in text recognition, the one behind "Text actions" in Snipping Tool. It runs on
// this PC and reads the languages installed in Windows.
import { runPowerShell } from './tools/shell.ts';
import { ToolError } from './tools/types.ts';

export interface Word { text: string; x: number; y: number; w: number; h: number }
export interface Reading { lines: Word[][]; turned: number; language: string } // turned: how far the picture had to be turned, in degrees

// Several pictures in one go, because starting takes longer than reading. Every language is tried. A
// page that gives little sense is also tried turned, and every page is looked at again in two smaller
// sizes, because Windows now and then passes over single words, above all in tables.
const LOOKS = [0.5, 0.75]; // measured: 14 of 400 words in tables missed without them, 3 with them
const SCRIPT = String.raw`
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$as = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation*1' } | Select-Object -First 1
function Await($op, $type) { $t = $as.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait() | Out-Null; $t.Result }
[void][Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
[void][Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
[void][Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
$engines = @([Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | Select-Object -First 4 | ForEach-Object { [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($_) } | Where-Object { $_ })
if (-not $engines.Count) { throw 'Windows has no language installed for reading text in pictures.' }
$limit = [Windows.Media.Ocr.OcrEngine]::MaxImageDimension
$inv = [Globalization.CultureInfo]::InvariantCulture
function Read-Turned($d, $turn, $zoom) {
  $max = [Math]::Max($d.PixelWidth, $d.PixelHeight)
  $scale = [Math]::Min($limit / $max, $zoom * $(if ($max -lt 1600) { 2 } else { 1 }))
  $t = New-Object Windows.Graphics.Imaging.BitmapTransform
  $t.ScaledWidth = [uint32]($d.PixelWidth * $scale); $t.ScaledHeight = [uint32]($d.PixelHeight * $scale); $t.InterpolationMode = 'Fant'
  $t.Rotation = @{ 0 = 'None'; 90 = 'Clockwise90Degrees'; 180 = 'Clockwise180Degrees'; 270 = 'Clockwise270Degrees' }[$turn]
  $b = Await ($d.GetSoftwareBitmapAsync('Bgra8', 'Premultiplied', $t, 'IgnoreExifOrientation', 'DoNotColorManage')) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $each = foreach ($e in $engines) {
    $r = Await ($e.RecognizeAsync($b)) ([Windows.Media.Ocr.OcrResult])
    $all = "$($r.Text)"
    $letters = ($all -replace '[\W_]').Length
    $sense = 0; foreach ($w in ($all -split '\s+')) { if ($w -cmatch '^\W*(\p{Lu}?\p{Ll}{2,}|\p{Lu}{3,}|\d{2,}|[\p{IsHiragana}\p{IsKatakana}\p{IsCJKUnifiedIdeographs}\p{IsHangulSyllables}]+)\W*$') { $sense += $w.Length } }
    [pscustomobject]@{ Result = $r; Letters = $letters; Sense = $sense; Language = $e.RecognizerLanguage.LanguageTag; Scale = $scale; Turn = $turn; Wide = $b.PixelWidth; High = $b.PixelHeight }
  }
  $b.Dispose()
  $top = $each | Sort-Object Sense -Descending | Select-Object -First 1
  [pscustomobject]@{ Turn = $turn; Letters = $top.Letters; Sense = $top.Sense; All = @($each) }
}
foreach ($file in $files) {
  $s = $null
  try {
    $f = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($file)) ([Windows.Storage.StorageFile])
    $s = Await ($f.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    $d = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($s)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $seen = @(Read-Turned $d 0 1)
    if ($page -and $seen[0].Sense -lt $seen[0].Letters * 0.7 + 8) { $seen += foreach ($turn in 90, 180, 270) { Read-Turned $d $turn 1 } }
    foreach ($one in @($seen)) { if ($one.Letters) { foreach ($zoom in $looks) { $seen += Read-Turned $d $one.Turn $zoom } } }
    $text = ($seen | ForEach-Object { $_.All } | ForEach-Object {
      $z = $_.Scale
      $lines = foreach ($l in $_.Result.Lines) { ($l.Words | ForEach-Object { $q = $_.BoundingRect; [string]::Format($inv, '{0:0},{1:0},{2:0},{3:0},{4}', ($q.X / $z), ($q.Y / $z), ($q.Width / $z), ($q.Height / $z), $_.Text) }) -join [char]9 }
      (@([string]::Format($inv, "{0} {1} {2:0.###} {3:0} {4:0}", $_.Turn, $_.Language, [double]$_.Result.TextAngle, ($_.Wide / $z), ($_.High / $z))) + @($lines)) -join [char]10 }) -join [char]12
  } catch { $text = '!' + $_.Exception.Message } finally { if ($s) { $s.Dispose() } }
  '<<<' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($text)) + '>>>'
}
`;

// The text in pictures, word by word and with its place. `page` is for scanned pages: they may lie on
// their side, and nothing should be missed. What could not be read is undefined.
export async function recognize(files: string[], { signal, page = false, looks = page ? LOOKS : [] }: { signal: AbortSignal; page?: boolean; looks?: number[] }): Promise<(Reading | undefined)[]> {
  if (!files.length) return [];
  const list = files.map((f) => `'${f.replace(/'/g, "''")}'`).join(', ');
  const out = await runPowerShell(`$files = @(${list})\n$page = $${page}\n$looks = @(${looks.join(', ')})\n${SCRIPT}`, { timeoutMs: 30_000 + files.length * 20_000, signal });
  const found = [...out.matchAll(/<<<([A-Za-z0-9+/=\s]*)>>>/g)].map((m) => Buffer.from(m[1]!, 'base64').toString('utf8'));
  if (found.length !== files.length) throw new ToolError(`Windows could not read this picture. ${out.replace(/<<<[\s\S]*>>>/, '').trim().slice(-200)}`);
  return found.map((t) => (t.startsWith('!') ? undefined : choose(t.split('\f').map((one) => {
    const [head, ...lines] = one.split('\n');
    const [turned, language, angle, wide, high] = head!.split(' ');
    const place = straight(Number(angle), Number(wide), Number(high));
    return {
      turned: Number(turned), language: language ?? '',
      lines: lines.filter(Boolean).map((l) => l.split('\t').map((w) => { const m = /^(-?\d+),(-?\d+),(\d+),(\d+),([\s\S]*)$/.exec(w)!; return { ...place({ x: Number(m[1]), y: Number(m[2]), w: Number(m[3]), h: Number(m[4]) }), text: m[5]! }; })),
    };
  }))));
}
// Windows guesses how far a page leans and gives places as if it had turned it back. On a page with
// little text that guess can be wrong, and the numbers of a table then stand one row too low. Pages
// are already straight when they get here, so its guess is taken out again.
const straight = (degrees: number, wide: number, high: number) => {
  const [sin, cos] = [Math.sin((degrees * Math.PI) / 180), Math.cos((degrees * Math.PI) / 180)];
  return <T extends { x: number; y: number; w: number; h: number }>(p: T) => {
    const [x, y] = [p.x + p.w / 2 - wide / 2, p.y + p.h / 2 - high / 2];
    return { ...p, x: Math.round(x * cos - y * sin + wide / 2 - p.w / 2), y: Math.round(x * sin + y * cos + high / 2 - p.h / 2) };
  };
};

// Words that are common in one language and rare in the others. The English reader reads Polish too,
// but loses every accent, and the Polish one puts accents into English.
const COMMON: Record<string, string> = {
  en: 'the and of is are for with this that it you your be from by not have will was', pl: 'i w z się na że nie jest oraz dla przez od jak lub po są dziękujemy zł',
  de: 'der die das und ist nicht mit für von den dem ein eine wir sie auf zu im bitte', fr: 'le les des et est une dans pour vous nous que qui sur avec du au votre être',
  es: 'el los las y es una para por con que del su se está más como al', it: 'il gli che è di per una con del della sono non nel alla si', pt: 'os as e é uma para com não do da em no na você são',
  nl: 'het een en van is niet met voor zijn op dat wij de aan bij ook',
};
const textIn = (r: Reading) => r.lines.map((l) => l.map((w) => w.text).join(' ')).join('\n');
const letters = (r: Reading) => textIn(r).replace(/[^\p{L}\p{N}]/gu, '').length;

// Of the readings of one picture, the one in its own language, with the words only others found.
export function choose(every: Reading[]): Reading {
  // Which way up: where the most words make sense, above all the common ones.
  const sense = (r: Reading) => {
    const words = textIn(r).split(/\s+/).map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''));
    const own = new Set(COMMON[r.language.split('-')[0]!]?.split(' '));
    return words.reduce((n, w) => n + (own.has(w.toLowerCase()) ? 10 : /^(\p{Lu}?\p{Ll}{2,}|\p{Lu}{3,}|\d{2,}|[^\p{Script=Latin}\p{N}]+)$/u.test(w) ? w.length : 0), 0);
  };
  const turned = every.map((r) => ({ turn: r.turned, n: sense(r) })).reduce((a, b) => (b.n > a.n * 1.1 ? b : a)).turn;
  const all = every.filter((r) => r.turned === turned);
  const most = Math.max(...all.map(letters));
  const fits = (r: Reading) => {
    const words = textIn(r).toLowerCase().split(/[^\p{L}\p{M}]+/u).filter(Boolean);
    const own = new Set(COMMON[r.language.split('-')[0]!]?.split(' '));
    const strange = words.join('').replace(/[\p{Script=Latin}\p{M}]/gu, '').length; // Japanese, Greek and so on
    return strange > words.join('').length * 0.3 ? 1 + strange / most : letters(r) < most * 0.85 ? -1 : words.filter((w) => own.has(w)).length / (words.length || 1);
  };
  // Equal ones keep the order of Windows, where the user's first language comes first.
  const ranked = all.map((r) => ({ r, n: fits(r) })).sort((a, b) => b.n - a.n).map((x) => x.r);
  const best = { ...ranked[0]!, lines: [...ranked[0]!.lines] };
  for (const other of ranked.slice(1).sort((a, b) => Number(b.language === best.language) - Number(a.language === best.language))) {
    for (const line of other.lines) {
      const known = best.lines.flat();
      const missed = line.filter((w) => /[\p{L}\p{N}]{2}|\p{N}/u.test(w.text) && !known.some((k) => Math.min(k.x + k.w, w.x + w.w) - Math.max(k.x, w.x) > 0.2 * Math.min(k.w, w.w) && Math.min(k.y + k.h, w.y + w.h) - Math.max(k.y, w.y) > 0.2 * Math.min(k.h, w.h)));
      if (missed.length) best.lines.push(missed);
    }
  }
  return best;
}

export async function ocrLanguages(): Promise<string[]> {
  const out = await runPowerShell('[void][Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]\n[Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | ForEach-Object { $_.DisplayName }', { timeoutMs: 20_000, signal: AbortSignal.timeout(25_000) });
  return out.split(/\r?\n/).filter(Boolean);
}
