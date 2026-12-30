# Dziennik formy

Codzienne wpisy: waga, kalorie, makro, trening, samopoczucie, sen. Statyczna aplikacja webowa (HTML, CSS, JS, bez backendu).
Dane leżą w `data/health.json` w tym repozytorium. Wpis można dodać w aplikacji albo napisać Claude'owi w czacie:
obie drogi zmieniają ten sam plik.

## Struktura

```
web/                          aplikacja (tylko to publikuje GitHub Pages)
  index.html
  css/  js/  fonts/  icons/
  vendor/chart.umd.min.js     Chart.js 4.5.1
  config.js                   owner/repo z danymi (MaciejPrzystarz/dziennik-formy)
data/health.json              dane, jedyne źródło prawdy
tests/                        testy obliczeń i formatu danych (index.html w przeglądarce, run.mjs w Node)
web/js/workouts.js            odczyt treningów zapisanych jak w notatkach, e1RM
web/js/plan.js                plan treningów i kalendarz redukcji 2027
web/js/gymform.js  draft.js   formularz treningu i szkic na telefonie
web/sw.js                     otwieranie aplikacji bez internetu
relay/fitatu-relay.gs         kalorie z Fitatu: skrypt Google Apps Script
CLAUDE.md                     zasady edycji danych dla Claude'a
.github/workflows/pages.yml   deploy web/ na GitHub Pages
.github/workflows/tests.yml   testy przy każdej zmianie w web/js/ i tests/
```

## Uruchomienie lokalne (IntelliJ)

1. File → Open → folder projektu.
2. Prawy klik na `web/index.html` → Open In → Browser. Wbudowany serwer IntelliJ poda stronę,
   a aplikacja przeczyta `data/health.json` z dysku (tylko podgląd).
   Alternatywa: w terminalu w katalogu projektu `jwebserver` (JDK 18+), potem http://localhost:8000/web/.
3. Przycisk „Pokaż przykładowe dane” pokazuje wszystkie funkcje na wymyślonych danych.

Nie otwieraj pliku bezpośrednio (`file://`): przeglądarka zablokuje odczyt danych.

## Publikacja

1. IntelliJ: Git → GitHub → Share Project on GitHub (np. nazwa `dziennik-formy`).
2. GitHub: Settings → Pages → Build and deployment → Source: **GitHub Actions**.
   Potem Actions → Pages → Run workflow (kolejne wdrożenia idą same po zmianach w `web/`).
3. Aplikacja działa pod `https://<login>.github.io/dziennik-formy/` i sama rozpoznaje repozytorium.

Prywatność: w publicznym repo waga i notatki są publiczne. GitHub Pages z prywatnego repo wymaga GitHub Pro
(darmowy w GitHub Student Developer Pack). Druga opcja: prywatne repo + Netlify (publish directory `web`,
w `web/config.js` wpisz `owner` i `repo`). Strona zawiera tylko aplikację; dane są pobierane przez API z tokenem.

## Token (zapis z aplikacji)

1. GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token.
2. Repository access: Only select repositories → to repozytorium.
3. Repository permissions → Contents: **Read and write**.
4. Expiration: np. 90 dni.
5. W aplikacji: ikona ustawień → Token GitHuba → Zapisz token.

Token zostaje w localStorage tej przeglądarki (na każdym urządzeniu wklejasz go raz). Nie wpisuj go do `config.js`
ani do repozytorium. Bez tokenu aplikacja działa w trybie podglądu.

## Wpisy przez Claude'a

Napisz np. „dziś 84,2, 2450 kcal, Upper A, samopoczucie 4”. Claude zmienia `data/health.json` według `CLAUDE.md`:

- **Claude Code** (np. w IntelliJ): edytuje plik na gałęzi `bufor`, robi commit i push.
- **claude.ai**: potrzebuje dostępu do repo przez GitHub API. Użyj osobnego tokenu jak wyżej, z krótkim terminem
  ważności, i usuń go po sesji.

Aplikacja przy każdym zapisie pobiera świeży plik i łączy zmiany pole po polu, więc wpis z czatu i wpis z telefonu
z tego samego dnia się nie nadpisują. Po powrocie do karty dane odświeżają się same.

## Jeden commit na tydzień

Wpisy z aplikacji i z czatu zapisują się na gałęzi `bufor` i od razu są widoczne na stronie. Na `main` trafiają raz
w tygodniu: w niedzielę o 23:00 `.github/workflows/weekly.yml` przenosi tydzień od poniedziałku do niedzieli jednym commitem
(np. 10.01 → 4.01–10.01), a `bufor` przebudowuje na nowym `main`. Wpis z niedzieli po 23:00 idzie z kolejnym tygodniem.
Podsumowanie tygodnia przychodzi mailem w poniedziałek o 8:00.

## Garmin

`.github/workflows/garmin.yml` pięć razy dziennie pobiera z Garmin Connect: sen i ocenę snu, wagę, kroki, tętno
spoczynkowe, stres, Body Battery, HRV ze statusem, VO2max i aktywności. Zapisuje je na `bufor`, więc są od razu na stronie
(linia pod wpisem dnia, kroki i tętno/HRV w kartach tygodni) i w cotygodniowym podsumowaniu. Sen, wagę i trening wpisane
ręcznie Garmin zostawia w spokoju. Działa przez nieoficjalną bibliotekę
[garminconnect](https://github.com/cyberjunky/python-garminconnect): Garmin jej nie wspiera, więc po zmianie logowania
u Garmina może przestać działać, dopóki biblioteka nie dostanie poprawki.

Podłączenie (raz):

1. Python 3.12+: `winget install Python.Python.3.12`, potem w nowym terminalu `pip install garminconnect==0.3.22`.
2. `python scripts/garmin_login.py`: e-mail, hasło i kod MFA do Garmin Connect. Hasło nigdzie się nie zapisuje, token
   ląduje w schowku.
3. Repo na GitHubie → Settings → Secrets and variables → Actions → New repository secret: `GARMIN_TOKENS`, wklej token.
4. Token do zapisu sekretu: GitHub → Settings → Developer settings → Fine-grained tokens → Generate new token,
   Only select repositories → `dziennik-formy`, Repository permissions → Secrets: Read and write, termin np. rok.
   Zapisz go jako sekret `SECRETS_TOKEN`. Potrzebny, bo Garmin zmienia token przy każdym odświeżeniu, a stary przestaje
   działać: workflow zapisuje nowy w `GARMIN_TOKENS`.
5. Actions → Garmin → Run workflow z zaznaczonym „Tylko pokaż”: w logu widać, co przyszło z Garmina, nic się nie zapisuje.
   Potem zwykłe uruchomienie albo czekanie na najbliższe zaplanowane.

Gdy Garmin przez ponad 30 dni nie był synchronizowany albo workflow pisze o błędzie logowania: punkt 2 i 3 jeszcze raz.

## Kalorie z Fitatu

Fitatu → Health Connect → HC Webhook (telefon) → `relay/fitatu-relay.gs` (Twój Google Apps Script) →
`.github/workflows/fitatu.yml` → `data/health.json`. Idą tylko sumy dnia, bez nazw posiłków. Kalorie wpisane ręcznie zawsze
wygrywają.

Podłączenie (raz):

1. Telefon: Health Connect → dane i dostęp → Odżywianie. Mają tam być wpisy z Fitatu. Jeśli ich nie ma: Fitatu → Ustawienia →
   Powiązane aplikacje → Health Connect i włącz zapisywanie posiłków.
2. Token: GitHub → Settings → Developer settings → Fine-grained tokens → Generate new token, Only select repositories →
   `dziennik-formy`, Contents: Read and write.
3. https://script.google.com → Nowy projekt. Wklej całą zawartość `relay/fitatu-relay.gs` w miejsce kodu i zapisz.
4. Ustawienia projektu (koło zębate) → Właściwości skryptu → dodaj `KEY` (długi losowy tekst, np. z menedżera haseł)
   i `GITHUB_TOKEN` (token z punktu 2).
5. Wdróż → Nowe wdrożenie → typ: Aplikacja internetowa. Wykonaj jako: Ja. Kto ma dostęp: Każdy. Zatwierdź dostęp
   i skopiuj adres kończący się na `/exec`.
6. Telefon: zainstaluj HC Webhook z Google Play. Zezwól tylko na Nutrition.
7. HC Webhook: adres `<adres z punktu 5>?key=<KEY>`, typ danych Nutrition, Resolution: **Daily**, tryb Interval co 60 minut, zapisz.
8. Sync Now. W Webhook Log ma być kod 200, a na GitHubie w Actions uruchomienie „Fitatu”. W aplikacji przy kaloriach
   pojawi się „z Fitatu”.

Gdy sumy przestają przychodzić: na telefonie wyłącz oszczędzanie baterii dla HC Webhook, a w skrypcie sprawdź Wykonania.
Po zmianie kodu skryptu trzeba zrobić nową wersję wdrożenia.

## Format danych

```json
{
  "settings": {"name": "Maciej", "startDate": "2027-01-03", "startWeight": 86.5, "targetWeight": 79,
               "targetDate": "2027-05-31", "kcalTarget": 2275, "proteinTarget": 170, "weeklyTrainings": 3,
               "trainings": ["Upper A", "Upper B", "Lower"]},
  "entries": [
    {"date": "2026-09-28", "weight": 84.2, "kcal": 2450, "protein": 160, "fat": 70, "carbs": 290, "training": "Upper A", "mood": 4, "sleep": 7.5, "sleepScore": 82, "note": "..."}
  ]
}
```

Jeden wpis na dzień. Wszystkie pola poza `date` są opcjonalne. Trening na siłowni siedzi w tym samym wpisie, w polu
`workout`, w formacie z notatek: `"workout": ["Pull up 20 - 2x6, 1x5", "M bench press 90 - 2x8"]`. Dzięki temu idzie
do repo tą samą drogą co reszta: zapis na `bufor`, raz w tygodniu jeden commit na `main`. `mood`: 1 źle, 2 słabo, 3 OK, 4 dobrze, 5 petarda.
`sleep`: godziny snu (np. 7.5), `sleepScore`: ocena snu 0–100. `protein`, `fat`, `carbs`: gramy białka, tłuszczów
i węglowodanów. Cele makro (`proteinTarget`, `fatTarget`, `carbsTarget`) są opcjonalne. `gym`: siłownia, `dayType`: `free` (wolny
dzień) albo `sick` (coś mnie bierze), `kcalFrom`: `fitatu`, gdy kalorie przyszły z synchronizacji.

## Siłownia

Zakładka Siłownia → Zapisz trening. Formularz podpowiada następny trening z kolejki i rozkłada ćwiczenia z planu.

- **Klikanie:** ciężar i powtórzenia są wpisane z ostatniego razu na tej siłowni. Popraw, co trzeba, i stuknij RIR: to zalicza
  serię. „Zamień” pokazuje zamienniki, resztę planu i ćwiczenia z historii, można też wpisać własne.
- **Tekst:** jak w notatkach, jedno ćwiczenie na linię: `Pull up 20 - 1x7 (RIR 1), 1x6 (RIR 0)`. Można wkleić całą notatkę
  z datami (`19.11 (upper B)` w pierwszej linii): każdy trening trafi na swój dzień.
- **Szkic:** każda zmiana od razu zapisuje się na telefonie. Po wyjściu z aplikacji formularz wraca sam, a po zamknięciu zostaje
  pasek „Trening w toku”. Szkic znika dopiero po udanym zapisie albo „Odrzuć”.
- **Bez internetu:** aplikacja się otwiera, a zapisany trening czeka na telefonie i wysyła się sam, gdy wróci zasięg.
- **Kolejka:** idzie trening robiony najdawniej. Nogi czekają na piątek albo sobotę, chyba że minęły już ponad 2 tygodnie.
  Po takiej przerwie dwa pierwsze treningi nóg są lekkie: po 1 serii, RIR 3.
- **Postęp:** e1RM = kg × (1 + (powtórzenia + RIR) / 30), przy podciąganiu z wagą ciała. Strzałka przy ćwiczeniu porównuje średnią
  z 3 ostatnich treningów z 3 wcześniejszymi; do 3% to „stoi”. Przy pojedynczym treningu ten sam ciężar porównują
  powtórzenia, a inny ciężar e1RM.

## Jak liczone są wskaźniki

- Sztanga: każdy kilogram celu to talerz (maks. 10 talerzy, przy większym celu talerz waży więcej).
  Liczy się średnia z 7 dni, więc jednodniowe wahania nie zdejmują talerzy.
- Tempo: nachylenie wagi z ostatnich 3 tygodni. Prognoza: data osiągnięcia celu przy tym tempie.
- Kalorie „w celu”: od 85% do 105% `kcalTarget`; powyżej 105% dzień jest „ponad cel”. Wolny dzień i niepełny dzisiejszy dzień
  z Fitatu nie wchodzą do średniej z 7 dni na przeglądzie.
- Sen: 7 h i więcej to noc „wystarczająca” (niebieski słupek), mniej to szary. Ocena snu ma osobny wykres 0–100.
- Makro: wykres pokazuje kalorie z każdego makro (białko i węgle 4 kcal/g, tłuszcze 9). Gdy w formularzu są wszystkie
  trzy, a pole kalorii jest puste, kalorie uzupełniają się same.
- Zależności: porównania z ostatnich 90 dni (sen a samopoczucie i jedzenie, trening a samopoczucie i sen, weekend
  a kalorie). Każde pojawia się, gdy obie grupy mają co najmniej 4 dni. Sen z danego dnia to noc przed nim.
- Skrót klawiszowy `n`: nowy wpis.

## Testy

Otwórz `tests/index.html` tak jak aplikację (IntelliJ: Open In → Browser) albo uruchom `node tests/run.mjs`.
GitHub Actions robi to samo przy każdym pushu zmieniającym `web/js/` lub `tests/`.
