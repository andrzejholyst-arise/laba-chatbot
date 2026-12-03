// Jedyne miejsce ustawień porannego briefingu. Zmień tutaj miasto, waluty lub temat prasówki.
// Region jest potrzebny, bo nazwa miasta bywa niejednoznaczna (np. Nowa Ruda jest w dwóch województwach).
export const BRIEFING_CITY = { miasto: "Nowa Ruda", kraj: "PL", region: "dolnośląskie" } as const;
// Kody ISO 4217; kursy to średnie kursy NBP wobec PLN.
export const BRIEFING_CURRENCIES = ["EUR", "USD"] as const;
// Temat prasówki z Google News (RSS); domyślnie pogoda w mieście z briefingu.
export const BRIEFING_NEWS_TOPIC = `pogoda ${BRIEFING_CITY.miasto}`;
