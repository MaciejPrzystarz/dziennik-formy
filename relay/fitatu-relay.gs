/* Kalorie z Fitatu → dziennik. Skrypt Google Apps Script na Twoim koncie Google.

   Droga danych: Fitatu → Health Connect (telefon) → aplikacja HC Webhook → ten skrypt → GitHub
   (.github/workflows/fitatu.yml) → data/health.json na gałęzi bufor.

   Do GitHuba idą tylko sumy dnia: data, kcal, białko, tłuszcz, węgle. Bez nazw posiłków, bo repo jest
   publiczne. Reszta tego, co przyśle telefon, jest pomijana.

   Ustawienia (Ustawienia projektu → Właściwości skryptu), nigdy w tym pliku:
     KEY           dowolny długi losowy tekst; ten sam w adresie w HC Webhook: .../exec?key=KEY
     GITHUB_TOKEN  fine-grained token tylko do repo dziennik-formy, Contents: Read and write
   Instrukcja krok po kroku: README, sekcja „Kalorie z Fitatu”. */

const REPO = 'MaciejPrzystarz/dziennik-formy';
const ZONE = 'Europe/Warsaw';

function doPost(e) {
  const props = PropertiesService.getScriptProperties();
  const key = props.getProperty('KEY');
  if (!key || !e || !e.parameter || e.parameter.key !== key) return answer('zły klucz');

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return answer('zajęte');
  try {
    const days = dailyTotals(JSON.parse(e.postData.contents).nutrition);
    // What GitHub didn't take last time goes along with the new numbers.
    const pending = Object.assign(JSON.parse(props.getProperty('PENDING') || '{}'), days);
    const sent = JSON.parse(props.getProperty('SENT') || '{}');
    const news = Object.keys(pending).filter((d) => JSON.stringify(pending[d]) !== JSON.stringify(sent[d])).sort();
    if (!news.length) return answer('bez zmian');
    props.setProperty('PENDING', JSON.stringify(pending));

    const code = dispatch(props.getProperty('GITHUB_TOKEN'), news.map((date) => Object.assign({ date: date }, pending[date])));
    if (code !== 204) return answer('GitHub: ' + code + ', spróbuję przy następnej synchronizacji');
    news.forEach((d) => { sent[d] = pending[d]; });
    props.setProperty('SENT', JSON.stringify(lastDays(sent, 7)));
    props.deleteProperty('PENDING');
    return answer('wysłane: ' + news.join(', '));
  } finally {
    lock.releaseLock();
  }
}

// HC Webhook with "Nutrition: Daily" sends one total per day that starts at midnight. A day cut by the
// 48-hour window starts later and is incomplete, so it's skipped. So are single meals (other settings).
function dailyTotals(list) {
  const out = {};
  (Array.isArray(list) ? list : []).forEach((n) => {
    const start = new Date(n.start_time);
    if (isNaN(start) || Utilities.formatDate(start, ZONE, 'HH:mm') !== '00:00') return;
    if (!(n.calories > 0)) return;
    const day = { kcal: Math.round(n.calories) };
    [['protein', n.protein_grams], ['fat', n.fat_grams], ['carbs', n.carbs_grams]].forEach((p) => {
      if (typeof p[1] === 'number') day[p[0]] = Math.round(p[1]);
    });
    out[Utilities.formatDate(start, ZONE, 'yyyy-MM-dd')] = day;
  });
  return out;
}

function lastDays(map, n) {
  const out = {};
  Object.keys(map).sort().slice(-n).forEach((d) => { out[d] = map[d]; });
  return out;
}

function dispatch(token, days) {
  return UrlFetchApp.fetch('https://api.github.com/repos/' + REPO + '/dispatches', {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json' },
    payload: JSON.stringify({ event_type: 'fitatu', client_payload: { days: days } }),
    muteHttpExceptions: true
  }).getResponseCode();
}

const answer = (text) => ContentService.createTextOutput(text);
