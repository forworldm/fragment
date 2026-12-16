/**
 * Maps Bling's free-form `metadata.region` or `ip_probe.*.reported_region`
 * (ISO-2, ISO-3, flag emoji, or common English/Chinese names) to an ISO 3166-1
 * alpha-2 code for `flag-icons`. Unrecognized values return null so the UI
 * displays the original text badge cleanly.
 */
const ALIASES: Record<string, string> = {
  // ISO-2 quirks & ISO-3
  uk: 'GB', gbr: 'GB', usa: 'US', chn: 'CN', hkg: 'HK', mac: 'MO', twn: 'TW',
  jpn: 'JP', kor: 'KR', sgp: 'SG', deu: 'DE', fra: 'FR', nld: 'NL', can: 'CA',
  aus: 'AU', nzl: 'NZ', rus: 'RU', ind: 'IN', bra: 'BR', che: 'CH', swe: 'SE',
  nor: 'NO', fin: 'FI', dnk: 'DK', pol: 'PL', ita: 'IT', esp: 'ES', irl: 'IE',
  aut: 'AT', bel: 'BE', lux: 'LU', rou: 'RO', cze: 'CZ', tur: 'TR', are: 'AE',
  mys: 'MY', tha: 'TH', vnm: 'VN', idn: 'ID', phl: 'PH', zaf: 'ZA', isr: 'IL',
  ukr: 'UA', mex: 'MX', arg: 'AR', chl: 'CL',

  // English names & major probe cities
  singapore: 'SG',
  'hong kong': 'HK', hongkong: 'HK',
  macau: 'MO', macao: 'MO',
  taiwan: 'TW', taipei: 'TW',
  japan: 'JP', tokyo: 'JP', osaka: 'JP',
  'south korea': 'KR', korea: 'KR', seoul: 'KR',
  china: 'CN', shanghai: 'CN', beijing: 'CN', shenzhen: 'CN', guangzhou: 'CN',
  'united states': 'US', 'united states of america': 'US', america: 'US',
  'los angeles': 'US', 'san jose': 'US', 'new york': 'US', seattle: 'US', dallas: 'US', chicago: 'US', miami: 'US', ashburn: 'US',
  canada: 'CA', toronto: 'CA', vancouver: 'CA', montreal: 'CA',
  germany: 'DE', frankfurt: 'DE', nuremberg: 'DE', falkenstein: 'DE', berlin: 'DE',
  'united kingdom': 'GB', britain: 'GB', england: 'GB', london: 'GB',
  france: 'FR', paris: 'FR',
  netherlands: 'NL', amsterdam: 'NL',
  switzerland: 'CH', zurich: 'CH',
  finland: 'FI', helsinki: 'FI',
  sweden: 'SE', stockholm: 'SE',
  norway: 'NO', oslo: 'NO',
  denmark: 'DK', copenhagen: 'DK',
  poland: 'PL', warsaw: 'PL',
  italy: 'IT', milan: 'IT',
  spain: 'ES', madrid: 'ES',
  ireland: 'IE', dublin: 'IE',
  austria: 'AT', vienna: 'AT',
  belgium: 'BE', brussels: 'BE',
  luxembourg: 'LU',
  romania: 'RO', bucharest: 'RO',
  czechia: 'CZ', 'czech republic': 'CZ', prague: 'CZ',
  russia: 'RU', moscow: 'RU',
  ukraine: 'UA', kyiv: 'UA',
  turkey: 'TR', turkiye: 'TR', istanbul: 'TR',
  uae: 'AE', 'united arab emirates': 'AE', dubai: 'AE',
  israel: 'IL',
  india: 'IN', mumbai: 'IN',
  australia: 'AU', sydney: 'AU', melbourne: 'AU',
  'new zealand': 'NZ', auckland: 'NZ',
  malaysia: 'MY', 'kuala lumpur': 'MY',
  thailand: 'TH', bangkok: 'TH',
  vietnam: 'VN', hanoi: 'VN',
  indonesia: 'ID', jakarta: 'ID',
  philippines: 'PH', manila: 'PH',
  brazil: 'BR', 'sao paulo': 'BR',
  mexico: 'MX', argentina: 'AR', chile: 'CL', 'south africa': 'ZA',

  // Chinese names
  新加坡: 'SG', 香港: 'HK', 中国香港: 'HK', 澳门: 'MO', 中国澳门: 'MO', 台湾: 'TW', 中国台湾: 'TW', 台北: 'TW',
  日本: 'JP', 东京: 'JP', 大阪: 'JP', 韩国: 'KR', 首尔: 'KR',
  中国: 'CN', 上海: 'CN', 北京: 'CN', 深圳: 'CN', 广州: 'CN',
  美国: 'US', 洛杉矶: 'US', 圣何塞: 'US', 纽约: 'US', 西雅图: 'US', 达拉斯: 'US',
  加拿大: 'CA', 多伦多: 'CA', 温哥华: 'CA',
  德国: 'DE', 法兰克福: 'DE', 纽伦堡: 'DE',
  英国: 'GB', 伦敦: 'GB', 法国: 'FR', 巴黎: 'FR', 荷兰: 'NL', 阿姆斯特丹: 'NL',
  瑞士: 'CH', 芬兰: 'FI', 赫尔辛基: 'FI', 瑞典: 'SE', 挪威: 'NO', 丹麦: 'DK',
  波兰: 'PL', 意大利: 'IT', 西班牙: 'ES', 爱尔兰: 'IE', 奥地利: 'AT', 比利时: 'BE',
  卢森堡: 'LU', 罗马尼亚: 'RO', 捷克: 'CZ', 俄罗斯: 'RU', 莫斯科: 'RU', 乌克兰: 'UA',
  土耳其: 'TR', 阿联酋: 'AE', 迪拜: 'AE', 以色列: 'IL', 印度: 'IN',
  澳大利亚: 'AU', 澳洲: 'AU', 悉尼: 'AU', 新西兰: 'NZ',
  马来西亚: 'MY', 泰国: 'TH', 越南: 'VN', 印尼: 'ID', 印度尼西亚: 'ID', 菲律宾: 'PH',
  巴西: 'BR', 墨西哥: 'MX', 阿根廷: 'AR', 智利: 'CL', 南非: 'ZA',
}

function fromFlagEmoji(raw: string): string | null {
  const chars = [...raw]
  if (chars.length < 2) return null
  const a = chars[0]!.codePointAt(0)!
  const b = chars[1]!.codePointAt(0)!
  if (a >= 0x1F1E6 && a <= 0x1F1FF && b >= 0x1F1E6 && b <= 0x1F1FF) {
    return String.fromCharCode(a - 0x1F1E6 + 65, b - 0x1F1E6 + 65)
  }
  return null
}

export function regionToCountryCode(region: string | null | undefined): string | null {
  const trimmed = region?.trim()
  if (!trimmed) return null

  const emoji = fromFlagEmoji(trimmed)
  if (emoji) return ALIASES[emoji.toLowerCase()] ?? emoji

  const lower = trimmed.toLowerCase()
  if (ALIASES[lower]) return ALIASES[lower]!

  if (/^[a-z]{2}$/i.test(trimmed)) return trimmed.toUpperCase()

  // Handle "US-West", "SG / 01", "Tokyo, JP", "Frankfurt, Germany"
  const parts = lower.split(/[\s,/·\-_()]+/).filter(Boolean)
  for (const part of parts) {
    if (ALIASES[part]) return ALIASES[part]!
  }
  const last = parts.at(-1)
  if (last && /^[a-z]{2}$/.test(last)) return last.toUpperCase()
  const first = parts[0]
  if (first && /^[a-z]{2}$/.test(first)) return first.toUpperCase()

  return null
}
