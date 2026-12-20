#!/usr/bin/env python3
"""Build data/players.json and data/world.json from downloaded ratings pages.
Usage: python3 -I tools/build_data.py <raw_html_dir> <out_data_dir>
"""
import json, os, sys, re, glob, math, statistics

RAW, OUT = sys.argv[1], sys.argv[2]

ATTR_KEYS = ['acceleration','sprintSpeed','agility','balance','jumping','stamina','strength','reactions',
  'aggression','composure','interceptions','positioning','vision','ballControl','crossing','curve','dribbling','finishing',
  'freeKickAccuracy','headingAccuracy','longPassing','longShots','penalties','shortPassing','shotPower','slidingTackle',
  'standingTackle','volleys','defensiveAwareness','gkDiving','gkHandling','gkKicking','gkPositioning','gkReflexes']

# EA league id -> (our id, name, country, tier, kind, extra)
LEAGUES = {
  13:  ('ENG1','Premier League','England',1,'playable'),
  14:  ('ENG2','Championship','England',2,'playable'),
  53:  ('ESP1','LaLiga','Spain',1,'playable'),
  31:  ('ITA1','Serie A','Italy',1,'playable'),
  19:  ('GER1','Bundesliga','Germany',1,'playable'),
  16:  ('FRA1','Ligue 1','France',1,'playable'),
  308: ('POR1','Liga Portugal','Portugal',1,'playable'),
  10:  ('NED1','Eredivisie','Netherlands',1,'playable'),
  4:   ('BEL1','Pro League','Belgium',1,'playable'),
  68:  ('TUR1','Süper Lig','Türkiye',1,'playable'),
  60:  ('ENG3','League One','England',3,'hidden'),
  54:  ('ESP2','LaLiga 2','Spain',2,'hidden'),
  32:  ('ITA2','Serie B','Italy',2,'hidden'),
  20:  ('GER2','2. Bundesliga','Germany',2,'hidden'),
  17:  ('FRA2','Ligue 2','France',2,'hidden'),
  50:  ('SCO1','Scottish Premiership','Scotland',1,'cupOnly'),
  80:  ('AUT1','Austrian Bundesliga','Austria',1,'cupOnly'),
  189: ('SUI1','Swiss Super League','Switzerland',1,'cupOnly'),
  1:   ('DEN1','Danish Superliga','Denmark',1,'cupOnly'),
  41:  ('NOR1','Eliteserien','Norway',1,'cupOnly'),
  56:  ('SWE1','Allsvenskan','Sweden',1,'cupOnly'),
  66:  ('POL1','Ekstraklasa','Poland',1,'cupOnly'),
  330: ('ROU1','SuperLiga','Romania',1,'cupOnly'),
  63:  ('GRE1','Greek Super League','Greece',1,'cupOnly'),
  319: ('CZE1','Czech First League','Czechia',1,'cupOnly'),
  317: ('CRO1','HNL','Croatia',1,'cupOnly'),
  332: ('UKR1','Ukrainian Premier League','Ukraine',1,'cupOnly'),
  2210:('CYP1','Cypriot First Division','Cyprus',1,'cupOnly'),
  2211:('HUN1','NB I','Hungary',1,'cupOnly'),
  2244:('AZE1','Azerbaijan Premier League','Azerbaijan',1,'cupOnly'),
  65:  ('IRL1','League of Ireland','Ireland',1,'cupOnly'),
  322: ('FIN1','Veikkausliiga','Finland',1,'cupOnly'),
  2274:('BUL1','First League','Bulgaria',1,'cupOnly'),
}
POOL_NAMES = {61:('ENG4','League Two','England'),2076:('GER3','3. Liga','Germany'),39:('USA1','MLS','USA'),350:('KSA1','Saudi Pro League','Saudi Arabia'),
  341:('MEX1','Liga MX','Mexico'),353:('ARG1','Liga Profesional','Argentina'),1003:('LIB','South America A','South America'),1014:('SUD','South America B','South America'),
  83:('KOR1','K League 1','South Korea'),351:('AUS1','A-League','Australia'),2012:('CHN1','Chinese Super League','China'),2149:('IND1','Indian Super League','India'),
  2267:('BRA1','Brazil','Brazil'),2271:('THA1','Thai League','Thailand'),2172:('UAE1','UAE Pro League','UAE'),2209:('COL1','Colombia','Colombia')}

PLAYABLE_CFG = {
  'ENG1': dict(tv=3_100_000_000, wage=1.0, rep=95, start='2026-08-22', ucl=4, uel=2, uecl=1, relegate='ENG2', relSpots=3, cup='FACUP', lcup='EFLCUP', scup='COMSHIELD'),
  'ENG2': dict(tv=260_000_000, wage=0.32, rep=62, start='2026-08-08', promote='ENG1', relegate='ENG3', relSpots=3, promSpots=3, playoff=True, cup='FACUP', lcup='EFLCUP'),
  'ESP1': dict(tv=1_650_000_000, wage=0.78, rep=90, start='2026-08-16', ucl=4, uel=2, uecl=1, relegate='ESP2', relSpots=3, cup='CDR', scup='SUPERCOPA'),
  'ITA1': dict(tv=1_150_000_000, wage=0.62, rep=86, start='2026-08-23', ucl=4, uel=2, uecl=1, relegate='ITA2', relSpots=3, cup='COPPA', scup='SUPERCOPPA'),
  'GER1': dict(tv=1_350_000_000, wage=0.72, rep=87, start='2026-08-28', ucl=4, uel=2, uecl=1, relegate='GER2', relSpots=2, cup='DFBPOKAL', scup='DFLSUPERCUP', winter=('2026-12-21','2027-01-08')),
  'FRA1': dict(tv=560_000_000, wage=0.58, rep=80, start='2026-08-22', ucl=3, uel=2, uecl=1, relegate='FRA2', relSpots=2, cup='CDF', scup='TDC', winter=('2026-12-21','2027-01-02')),
  'POR1': dict(tv=210_000_000, wage=0.30, rep=72, start='2026-08-09', ucl=2, uel=1, uecl=1, cup='TACA', lcup='TACALIGA', scup='SUPERTACA'),
  'NED1': dict(tv=110_000_000, wage=0.26, rep=70, start='2026-08-08', ucl=2, uel=1, uecl=1, cup='KNVB', scup='JCS', winter=('2026-12-22','2027-01-09')),
  'BEL1': dict(tv=95_000_000, wage=0.22, rep=64, start='2026-07-25', ucl=1, uel=1, uecl=2, cup='BECUP', scup='BESUPER'),
  'TUR1': dict(tv=230_000_000, wage=0.45, rep=68, start='2026-08-08', ucl=1, uel=1, uecl=2, cup='TRCUP', scup='TRSUPER'),
}
HIDDEN_CFG = {'ENG3': dict(promote='ENG2', promSpots=3, wage=0.12, rep=45, tv=40_000_000),
              'ESP2': dict(promote='ESP1', promSpots=3, wage=0.18, rep=55, tv=90_000_000),
              'ITA2': dict(promote='ITA1', promSpots=3, wage=0.16, rep=52, tv=60_000_000),
              'GER2': dict(promote='GER1', promSpots=2, wage=0.22, rep=58, tv=200_000_000),
              'FRA2': dict(promote='FRA1', promSpots=2, wage=0.14, rep=48, tv=40_000_000)}
WAGE_POOL = {'KSA1':1.3,'USA1':0.4,'MEX1':0.35,'ARG1':0.12,'LIB':0.25,'SUD':0.12,'ENG4':0.07,'GER3':0.1,'AUS1':0.1,'CHN1':0.25,'KOR1':0.1,'IND1':0.06,'UAE1':0.5}

# Famous clubs: (name substring as EA labels them) -> prestige bonus
FAME = {'Real Madrid':14,'FC Barcelona':13,'Manchester City':11,'Liverpool':12,'Arsenal':10,'Manchester Utd':12,'Man Utd':12,'Chelsea':10,
  'Spurs':7,'Tottenham':7,'FC Bayern':14,'Borussia Dortmund':8,'Paris SG':11,'Juventus':10,'Inter':9,'Milan':9,'Napoli':6,'Atlético':8,
  'Benfica':8,'FC Porto':8,'Sporting':6,'Ajax':8,'PSV':5,'Feyenoord':5,'Galatasaray':6,'Fenerbahçe':6,'Beşiktaş':4,'Celtic':6,'Rangers':5,
  'OM':5,'Marseille':5,'OL':4,'Lyon':4,'Roma':5,'Leverkusen':5,'Newcastle':5,'Aston Villa':4,'Club Brugge':3,'Anderlecht':3,'Sevilla':4,
  'Valencia':3,'Athletic Club':4,'Schalke':4,'Hamburger SV':4,'Lazio':3,'Everton':3,'West Ham':3,'RB Leipzig':2}
CAPACITY = {'Real Madrid':83000,'FC Barcelona':99000,'Manchester Utd':74000,'Man Utd':74000,'Arsenal':60700,'Spurs':62850,'West Ham':62500,
  'Manchester City':61400,'Liverpool':61000,'Newcastle':52300,'Chelsea':40300,'Aston Villa':42600,'Everton':52800,'Sunderland':49000,'Leeds':37600,
  'FC Bayern':75000,'Borussia Dortmund':81300,'Paris SG':47900,'OM':67400,'OL':59000,'Juventus':41500,'Inter':75800,'Milan':75800,'Roma':70600,
  'Lazio':70600,'Napoli':54700,'Atlético':70400,'Sevilla':43800,'Valencia':49400,'Real Betis':60700,'Athletic Club':53300,'Benfica':64600,
  'FC Porto':50000,'Sporting':50000,'Ajax':55500,'PSV':35000,'Feyenoord':47500,'Galatasaray':52200,'Fenerbahçe':47800,'Beşiktaş':42500,
  'Celtic':60400,'Rangers':50800,'Club Brugge':29000,'Anderlecht':22500,'Schalke':62000,'Hamburger SV':57000,'Eintracht Frankfurt':58000,
  'VfB Stuttgart':60400,'M\'gladbach':54000,'Leverkusen':30200,'RB Leipzig':47800,'LOSC':50100,'RC Lens':38200,'Wolverhampton':31750,
  'Brighton':31800,'Crystal Palace':25500,'Nottm Forest':30400,'Fulham':29600,'Brentford':17250,'Bournemouth':11300,'Burnley':21900}

def match_key(name, table):
  for k, v in table.items():
    if re.search(r'(^|[^\w])' + re.escape(k.lower()) + r'($|[^\w])', name.lower()): return v
  return None

RENAME = {'Lombardia FC': 'Inter', 'Milano FC': 'AC Milan', 'Bergamo Calcio': 'Atalanta'}

def parse_page(path):
  h = open(path, encoding='utf-8').read()
  s = h.find('__NEXT_DATA__'); s = h.find('>', s) + 1; e = h.find('</script>', s)
  return json.loads(h[s:e])

pages = sorted(glob.glob(os.path.join(RAW, 'p*.html')))
items, team_groups, nations = {}, None, {}
for p in pages:
  try: nd = parse_page(p)
  except Exception as ex: print('bad page', p, ex); continue
  pp = nd['props']['pageProps']
  if team_groups is None: team_groups = pp['auxData']['defaultLocaleFilters']['teamGroups']
  for it in pp['ratingDetails']['items']:
    items[it['id']] = it
print('raw players', len(items))

team_league, team_name = {}, {}
for g in team_groups:
  if g['gender']['id'] != 0: continue
  lid = int(g['id'])
  for t in g['teams']:
    team_league[t['id']] = lid; team_name[t['id']] = t['label']

POS_MAP = {'GK':'GK','CB':'CB','LB':'LB','RB':'RB','LWB':'LWB','RWB':'RWB','CDM':'CDM','CM':'CM','CAM':'CAM','LM':'LM','RM':'RM','LW':'LW','RW':'RW','ST':'ST','CF':'ST','LF':'LW','RF':'RW'}

players, skipped = [], 0
club_players = {}
for it in items.values():
  if it.get('gender', {}).get('id') != 0: continue
  team = it.get('team') or {}
  tid = team.get('id')
  if tid not in team_league: skipped += 1; continue
  st = it['stats']
  attrs = [int(st.get(k, {}).get('value', 30) or 30) for k in ATTR_KEYS]
  m, d, y = it['birthdate'].split(' ')[0].split('/')
  born = f'{int(y):04d}-{int(m):02d}-{int(d):02d}'
  pos = POS_MAP.get(it['position']['shortLabel'], 'CM')
  alts = []
  for a in it.get('alternatePositions') or []:
    q = POS_MAP.get(a['shortLabel'])
    if q and q != pos and q not in alts: alts.append(q)
  traits = [a['label'] for a in it.get('playerAbilities') or []]
  nat = it['nationality']; nations[nat['id']] = nat['label']
  foot = 'R' if it.get('preferredFoot') == 1 else 'L'
  players.append([it['id'], it['firstName'] or '', it['lastName'] or '', it.get('commonName') or '', nat['id'], born, foot,
                  it.get('weakFootAbility') or 3, it.get('skillMoves') or 2, pos, alts, tid, it['overallRating'], attrs, traits])
  club_players.setdefault(tid, []).append(it['overallRating'])
print('men kept', len(players), 'skipped (no club)', skipped)

leagues, clubs = {}, []
for g in team_groups:
  if g['gender']['id'] != 0: continue
  lid = int(g['id'])
  if lid in LEAGUES:
    code, name, country, tier, kind = LEAGUES[lid]
  elif lid in POOL_NAMES:
    code, name, country = POOL_NAMES[lid]; tier, kind = 1, 'pool'
  else:
    code, name, country, tier, kind = f'X{lid}', g['label'], g['region']['label'], 1, 'pool'
  L = leagues.setdefault(code, dict(id=code, name=name, country=country, tier=tier, kind=kind, clubIds=[], eaId=lid))
  cfg = PLAYABLE_CFG.get(code) or HIDDEN_CFG.get(code) or {}
  L.update(tvPool=cfg.get('tv', 20_000_000 if kind != 'pool' else 0), wageFactor=cfg.get('wage', WAGE_POOL.get(code, 0.15)),
           reputation=cfg.get('rep', 40 if kind == 'cupOnly' else 35), startDate=cfg.get('start'),
           promoteTo=cfg.get('promote'), relegateTo=cfg.get('relegate'), relegationSpots=cfg.get('relSpots', 0),
           promotionSpots=cfg.get('promSpots', 0), playoff=cfg.get('playoff', False),
           europe=dict(ucl=cfg.get('ucl', 0), uel=cfg.get('uel', 0), uecl=cfg.get('uecl', 0)),
           cupId=cfg.get('cup'), leagueCupId=cfg.get('lcup'), superCupId=cfg.get('scup'),
           winterBreak=list(cfg['winter']) if 'winter' in cfg else None)
  for t in g['teams']:
    tid = t['id']; ovrs = sorted(club_players.get(tid, []), reverse=True)
    if len(ovrs) < 11: continue
    L['clubIds'].append(tid)
    top = ovrs[:16]; strength = sum(top) / len(top)
    clubs.append(dict(id=tid, name=RENAME.get(t['label'], t['label']), leagueId=code, country=country, strength=round(strength, 2), nPlayers=len(ovrs)))

# prestige: squad strength mapped 55..88 -> 20..92, plus fame, plus league reputation pull
for c in clubs:
  L = leagues[c['leagueId']]
  base = (c['strength'] - 55) / (88 - 55) * 72 + 20
  fame = match_key(c['name'], FAME) or 0
  pres = base * 0.8 + L['reputation'] * 0.2 + fame
  c['prestige'] = int(max(5, min(99, round(pres))))
  cap = match_key(c['name'], CAPACITY)
  c['capacity'] = cap or int(max(4000, min(60000, 3000 + c['prestige'] ** 2 * 5.2 * (1.15 if L['tier'] == 1 else 0.8))))
  c['ticketPrice'] = int(round(15 + c['prestige'] * 0.9 * (1.4 if c['leagueId'] == 'ENG1' else 1.0)))
  # budgets scale with league TV share + prestige (commercial pull)
  n = max(1, len(L['clubIds']))
  tv_share = L['tvPool'] / n
  commercial = (c['prestige'] / 100) ** 3 * 520_000_000
  revenue = tv_share + commercial + c['capacity'] * c['ticketPrice'] * 22
  c['revenueEst'] = int(revenue)
  c['wageBudget'] = int(revenue * 0.58 / 52)
  c['transferBudget'] = int(max(250_000, revenue * 0.22 * (0.7 + c['prestige'] / 200)))
  c['balance'] = int(revenue * 0.25)
  short = c['name']
  for a, b in [('FC ', ''), (' FC', ''), ('AFC ', ''), (' CF', ''), ('Club ', ''), ('Real ', 'R. '), ('Sporting ', 'Sp. ')]:
    short = short.replace(a, b)
  c['short'] = short[:16]

leagues = {k: v for k, v in leagues.items() if v['clubIds']}
world = dict(nations={str(k): v for k, v in nations.items()}, leagues=list(leagues.values()), clubs=clubs)
os.makedirs(OUT, exist_ok=True)
json.dump(dict(attrKeys=ATTR_KEYS, players=players), open(os.path.join(OUT, 'players.json'), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
json.dump(world, open(os.path.join(OUT, 'world.json'), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'), indent=None)
for k, L in sorted(leagues.items(), key=lambda kv: (kv[1]['kind'], kv[0])):
  print(f"{k:6} {L['kind']:9} {L['name'][:24]:24} clubs={len(L['clubIds'])}")
print('clubs', len(clubs), 'players', len(players))
