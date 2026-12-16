# Rudy barber – jak uruchomić stronę (ok. 15 minut, wszystko za darmo)

Strona składa się z dwóch części: **bazy danych** (Supabase, tu zapisują się wizyty i grafik) oraz **hostingu** (Netlify, tu „mieszka” strona).

## Krok 1. Baza danych – Supabase
1. Wejdź na https://supabase.com, kliknij **Start your project** i załóż darmowe konto (np. przez GitHub lub e-mail).
2. **New project** → nazwa `rudybarber`, region **Central EU (Frankfurt)**, wymyśl hasło do bazy (zapisz je gdzieś, nie będzie potrzebne na co dzień).
3. Gdy projekt się utworzy: menu po lewej **SQL Editor** → **New query**.
4. Otwórz plik `supabase.sql`, w **ostatniej linijce** zamień `wpisz-email-barbera@example.com` na e-mail barbera. Wklej całość i kliknij **Run**. Powinno pojawić się „Success”.
5. **Authentication → Users → Add user → Create new user**: wpisz ten sam e-mail barbera i hasło do panelu. Zaznacz **Auto Confirm User**.
6. (Zalecane) **Authentication → Sign In / Providers**: wyłącz **Allow new users to sign up**.
7. Kliknij **Connect** (u góry) albo **Project Settings → API** i skopiuj:
   - **Project URL** (np. `https://abcd1234.supabase.co`)
   - klucz **anon / publishable** (ten jest publiczny, można go pokazać na stronie; NIE kopiuj klucza `service_role` / `secret`).

## Krok 2. Wpisz klucze
Otwórz plik `strona/config.js` i wklej Project URL oraz klucz w miejsca `SUPABASE_URL` i `SUPABASE_KEY`.
(Możesz też po prostu wkleić mi te dwie wartości, a ja przygotuję gotowy plik.)

## Krok 3. Hosting – Netlify
1. Wejdź na https://app.netlify.com/drop i załóż darmowe konto.
2. Przeciągnij folder **`strona`** (z uzupełnionym `config.js`) na stronę. Plik `supabase.sql` zostaje u Ciebie, nie wrzucaj go.
3. Po chwili dostaniesz adres typu `https://coś-losowego.netlify.app`. W **Site configuration → Change site name** możesz zmienić go np. na `rudybarber` → `https://rudybarber.netlify.app`.

## Gotowe
- Strona dla klientów: `https://rudybarber.netlify.app`
- Panel barbera: `https://rudybarber.netlify.app/panel.html`

**Pierwsze kroki w panelu:** zaloguj się → zakładka **Grafik** → w „Stały tydzień” włącz dni pracy i ustaw godziny. Żeby zrobić przerwę, dodaj drugi blok (np. 08:00–10:00 i 14:00–18:00). Wszystko zapisuje się samo. Pojedyncze dni i urlopy zmieniasz w „Wyjątki”.

**Panel jako apka:** otwórz panel na telefonie → Android/Chrome: menu ⋮ → „Dodaj do ekranu głównego” / „Zainstaluj”; iPhone/Safari: Udostępnij → „Do ekranu początkowego”.

**Dobrze wiedzieć:** darmowy projekt Supabase usypia się po ok. tygodniu zupełnego braku ruchu. Przy normalnym korzystaniu ze strony to się nie zdarzy, a gdyby jednak, wystarczy kliknąć „Restore” w panelu Supabase.
