export type OutletDesign = 'uk' | 'australia' | 'us' | 'japan' | 'europe' | 'india' | 'brazil' | 'generic'

/**
 * The countries that use each design, as two letter country codes. A country
 * with more than one kind of outlet is listed under its most common one.
 */
const countries: Record<Exclude<OutletDesign, 'generic'>, string> = {
  uk: 'GB IE IM JE GG GI MT CY HK MO SG MY BN AE QA KW BH OM SA LK KE UG TZ GH NG ZM ZW MW MU SC',
  australia: 'AU NZ CN AR FJ PG SB TO WS VU NR KI TV',
  us: 'US CA MX TW TH PH PR VI GU AS MP CO VE EC PA CR NI HN SV GT BZ DO HT JM BS BB TT BM KY',
  japan: 'JP',
  europe: 'AT BE DE DK ES FR IT NL PT PL CZ SK HU RO BG GR HR SI RS BA ME MK AL XK MD UA BY RU EE LV LT FI SE NO IS '
    + 'LU AD MC SM VA FO GL TR GE AM AZ KZ KG UZ TJ TM MN KR ID VN IL IR EG MA DZ TN SN CI CM',
  india: 'IN NP BD PK ZA NA LS SZ BW',
  brazil: 'BR CH LI',
}

const designByCountry = new Map(
  Object.entries(countries).flatMap(([design, codes]) => codes.split(' ').map(code => [code, design as OutletDesign] as const)),
)

/**
 * Pick the outlet design for a browser language such as `en-GB`. A language
 * with no country, such as `de`, uses the country it is most spoken in.
 */
export function outletDesignFor(browserLang?: string | null): OutletDesign {
  if (!browserLang) {
    return 'generic'
  }

  try {
    const country = new Intl.Locale(browserLang).maximize().region
    return designByCountry.get(country ?? '') ?? 'generic'
  } catch {
    // Not a valid language tag
    return 'generic'
  }
}
