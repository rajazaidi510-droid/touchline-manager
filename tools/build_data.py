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
  341:('MEX1','Liga MX','Mexico'),353:('ARG1','Liga Profesional','Argentina'),1003:('LIB','CONMEBOL Libertadores','South America'),1014:('SUD','CONMEBOL Sudamericana','South America'),
  83:('KOR1','K League 1','South Korea'),351:('AUS1','A-League','Australia'),2012:('CHN1','Chinese Super League','China'),2149:('IND1','Indian Super League','India'),
  2267:('BRA1','Brasileirão','Brazil'),2271:('THA1','Thai League','Thailand'),2172:('UAE1','UAE Pro League','UAE'),2209:('COL1','Categoría Primera A','Colombia')}
DROP_EA_LEAGUES = {2149}   # Indian Super League: 11 leftover clubs, not a real league in this data set
EXTRA_POOL = {'BEL2': ('Challenger Pro League', 'Belgium')}   # Pro League clubs beyond the 16-club format drop here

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
WAGE_POOL = {'KSA1':1.3,'USA1':0.4,'MEX1':0.35,'ARG1':0.12,'LIB':0.25,'SUD':0.12,'ENG4':0.07,'GER3':0.1,'AUS1':0.1,'CHN1':0.25,'KOR1':0.1,'IND1':0.06,'BEL2':0.06,'UAE1':0.5}

# Prestige bonus by exact EA team id (no name matching: substrings hit unrelated clubs).
FAME = {243:14, 241:13, 10:11, 9:12, 1:10, 11:12, 5:10, 18:7, 21:14, 22:8, 73:11, 45:10, 131682:9, 131681:9, 48:6, 240:8,
  234:8, 236:8, 237:6, 245:8, 247:5, 246:5, 325:6, 326:6, 327:4, 78:6, 86:5, 219:5, 66:4, 52:5, 32:5, 13:5, 2:4, 231:3, 229:3,
  481:4, 461:3, 448:4, 34:4, 28:4, 115841:3, 7:3, 19:3, 112172:2}

# club id -> (short name, full name or None, stadium capacity, head coach as of 2025/26 or None). Hand-written; ids are EA team ids.
CLUBS = {
  # ---- Premier League
  1:('Arsenal',None,60700,'Mikel Arteta'), 2:('Aston Villa',None,42700,'Unai Emery'), 5:('Chelsea',None,40200,'Liam Rosenior'),
  7:('Everton',None,52800,'David Moyes'), 9:('Liverpool',None,61300,'Arne Slot'), 10:('Man City','Manchester City',53400,'Pep Guardiola'),
  11:('Man Utd','Manchester United',74000,None), 13:('Newcastle','Newcastle United',52300,'Eddie Howe'),
  14:("Nott'm Forest",'Nottingham Forest',30400,'Sean Dyche'), 18:('Spurs','Tottenham Hotspur',62850,None),
  144:('Fulham',None,29600,'Marco Silva'), 1799:('Crystal Palace',None,25500,'Oliver Glasner'), 1808:('Brighton','Brighton & Hove Albion',31900,'Fabian Hürzeler'),
  1925:('Brentford',None,17250,'Keith Andrews'), 1943:('Bournemouth','AFC Bournemouth',11300,'Andoni Iraola'), 8:('Leeds','Leeds United',37600,'Daniel Farke'),
  106:('Sunderland',None,49000,'Régis Le Bris'), 1800:('Coventry','Coventry City',32600,'Frank Lampard'), 1952:('Hull','Hull City',25600,'Sergej Jakirović'),
  94:('Ipswich','Ipswich Town',29800,'Kieran McKenna'),
  # ---- Championship
  88:('Birmingham','Birmingham City',29400,'Chris Davies'), 89:('Charlton','Charlton Athletic',27100,None), 1947:('Wrexham',None,13300,'Phil Parkinson'),
  109:('West Brom','West Bromwich Albion',26700,None), 1790:('Portsmouth',None,20900,'John Mousinho'), 1792:('Norwich','Norwich City',27400,None),
  1794:('Sheffield Utd','Sheffield United',32000,'Chris Wilder'), 1795:('Watford',None,22200,None), 1801:('Preston','Preston North End',23400,'Paul Heckingbottom'),
  1806:('Stoke','Stoke City',30000,'Mark Robins'), 1919:('Bristol City',None,27000,'Gerhard Struber'), 1960:('Swansea','Swansea City',21100,'Vitor Matos'),
  17:('Southampton',None,32400,None), 3:('Blackburn','Blackburn Rovers',31400,'Valérien Ismaël'), 12:('Middlesbrough',None,34700,'Kim Hellberg'),
  15:('QPR','Queens Park Rangers',18400,None), 91:('Derby','Derby County',32600,'John Eustace'), 97:('Millwall',None,20100,'Alex Neil'),
  149:('Lincoln','Lincoln City',10100,'Michael Skubala'), 1796:('Burnley',None,21900,'Scott Parker'), 1961:('Cardiff','Cardiff City',33300,None),
  4:('Bolton','Bolton Wanderers',28700,None), 19:('West Ham','West Ham United',62500,'Nuno Espírito Santo'), 110:('Wolves','Wolverhampton Wanderers',31750,'Rob Edwards'),
  # ---- LaLiga
  240:('Atlético',"Atlético de Madrid",70500,'Diego Simeone'), 241:('Barcelona','FC Barcelona',99000,'Hansi Flick'), 242:('Deportivo','Deportivo La Coruña',32700,'Antonio Hidalgo'),
  243:('Real Madrid',None,83000,None), 448:('Athletic Club',None,53300,'Ernesto Valverde'), 449:('Betis','Real Betis',60700,'Manuel Pellegrini'),
  450:('Celta','Celta de Vigo',24800,'Claudio Giráldez'), 452:('Espanyol','RCD Espanyol',40000,'Manolo González'), 456:('Racing','Racing de Santander',22200,None),
  457:('Real Sociedad',None,39500,'Pellegrino Matarazzo'), 461:('Valencia','Valencia CF',49400,'Carlos Corberán'), 463:('Alavés','Deportivo Alavés',19800,'Eduardo Coudet'),
  468:('Elche','Elche CF',31400,'Eder Sarabia'), 479:('Osasuna','CA Osasuna',23600,'Alessio Lisci'), 480:('Rayo Vallecano',None,14700,'Íñigo Pérez'),
  481:('Sevilla','Sevilla FC',43900,'Matías Almeyda'), 483:('Villarreal','Villarreal CF',23000,'Marcelino'), 573:('Málaga','Málaga CF',30000,None),
  1853:('Levante','Levante UD',26400,None), 1860:('Getafe','Getafe CF',16500,'José Bordalás'),
  # ---- Serie A
  45:('Juventus',None,41500,'Luciano Spalletti'), 48:('Napoli','SSC Napoli',54700,'Antonio Conte'), 50:('Parma',None,22400,'Carlos Cuesta'),
  52:('Roma','AS Roma',70600,'Gian Piero Gasperini'), 54:('Torino',None,28000,'Marco Baroni'), 189:('Bologna',None,36500,'Vincenzo Italiano'),
  55:('Udinese',None,25100,'Kosta Runjaić'), 347:('Lecce',None,31500,'Eusebio Di Francesco'), 1745:('Como',None,13600,'Cesc Fàbregas'),
  1842:('Cagliari',None,16400,'Fabio Pisacane'), 110374:('Fiorentina',None,43100,None), 110556:('Genoa',None,36600,'Daniele De Rossi'),
  115841:('Lazio','SS Lazio',70600,None), 115845:('Atalanta',None,25000,None), 131682:('Inter',None,75800,'Cristian Chivu'),
  131681:('Milan','AC Milan',75800,'Massimiliano Allegri'), 111974:('Sassuolo',None,21500,'Fabio Grosso'), 111811:('Monza',None,16900,None),
  205:('Venezia',None,11200,None), 111657:('Frosinone',None,16200,None),
  # ---- Bundesliga
  112172:('Leipzig','RB Leipzig',47800,'Ole Werner'), 28:('Hamburg','Hamburger SV',57000,'Merlin Polzin'), 31:('Köln','1. FC Köln',50000,'Lukas Kwasniok'),
  21:('Bayern','FC Bayern München',75000,'Vincent Kompany'), 22:('Dortmund','Borussia Dortmund',81400,'Niko Kovač'), 32:('Leverkusen','Bayer 04 Leverkusen',30200,None),
  23:('Gladbach','Borussia Mönchengladbach',54000,'Eugen Polanski'), 25:('Freiburg','SC Freiburg',34700,'Julian Schuster'), 36:('Stuttgart','VfB Stuttgart',60400,'Sebastian Hoeneß'),
  38:('Werder Bremen','SV Werder Bremen',42100,'Horst Steffen'), 169:('Mainz','1. FSV Mainz 05',33300,'Bo Henriksen'), 1824:('Frankfurt','Eintracht Frankfurt',58000,None),
  1831:('Union Berlin','1. FC Union Berlin',22000,None), 10029:('Hoffenheim','TSG Hoffenheim',30200,'Christian Ilzer'), 100409:('Augsburg','FC Augsburg',30700,'Sandro Wagner'),
  34:('Schalke','FC Schalke 04',62300,'Miron Muslic'), 580:('Elversberg','SV Elversberg',10000,None), 10030:('Paderborn','SC Paderborn 07',15000,None),
  # ---- Ligue 1
  57:('Auxerre','AJ Auxerre',18500,'Christophe Pélissier'), 64:('Lens','RC Lens',38200,'Pierre Sage'), 65:('Lille','LOSC Lille',50200,'Bruno Genesio'),
  66:('Lyon','Olympique Lyonnais',59200,None), 69:('Monaco','AS Monaco',18500,'Sébastien Pocognoli'), 72:('Nice','OGC Nice',35600,None),
  73:('PSG','Paris Saint-Germain',47900,'Luis Enrique'), 74:('Rennes','Stade Rennais',29800,'Habib Beye'), 76:('Strasbourg','RC Strasbourg',29300,None),
  217:('Lorient','FC Lorient',18100,'Olivier Pantaloni'), 219:('Marseille','Olympique de Marseille',67400,'Roberto De Zerbi'), 378:('Brest','Stade Brestois 29',15900,'Éric Roy'),
  1530:('Angers','Angers SCO',17000,'Alexandre Dujeux'), 1738:('Le Havre','Le Havre AC',25200,'Didier Digard'), 1809:('Toulouse','Toulouse FC',33200,'Carles Martínez Novell'),
  111817:('Paris FC',None,20000,'Stéphane Gilli'), 294:('Troyes','ESTAC Troyes',20400,'Stéphane Dumont'), 1739:('Le Mans','Le Mans FC',25100,None),
  # ---- Liga Portugal
  234:('Benfica','SL Benfica',64600,'José Mourinho'), 236:('Porto','FC Porto',50000,'Francesco Farioli'), 237:('Sporting CP',None,50100,'Rui Borges'),
  718:('Estrela',"Estrela da Amadora",9300,None), 744:('Rio Ave','Rio Ave FC',12800,None), 1438:('Santa Clara',None,12500,None), 1887:('Vitória SC',None,30000,None),
  1888:('Gil Vicente',None,12000,None), 1891:('Nacional','CD Nacional',5100,None), 1896:('Braga','SC Braga',30300,'Carlos Vicens'), 1900:('Moreirense','Moreirense FC',6200,None),
  10020:('Estoril','Estoril Praia',8000,'Ian Cathro'), 112513:('Arouca',None,5600,None), 112809:('Famalicão','FC Famalicão',5300,None), 114510:('Casa Pia','Casa Pia AC',6000,None),
  717:('Alverca','FC Alverca',5000,None), 1893:('Marítimo','CS Marítimo',10900,None), 112587:('Viseu','Académico de Viseu FC',9000,None),
  # ---- Eredivisie
  245:('Ajax',None,55900,None), 246:('Feyenoord',None,47500,'Robin van Persie'), 247:('PSV',None,36500,'Peter Bosz'), 634:('Fortuna Sittard',None,12500,'Danny Buijs'),
  1903:('Utrecht','FC Utrecht',23800,None), 1906:('AZ','AZ Alkmaar',19500,'Maarten Martens'), 1908:('Twente','FC Twente',30200,'Joseph Oosting'),
  1910:('NEC','NEC Nijmegen',12500,'Rogier Meijer'), 1913:('Heerenveen','SC Heerenveen',27200,'Johnny Jansen'), 1914:('PEC Zwolle',None,14000,None),
  1971:('Excelsior',None,4500,None), 100632:('Go Ahead','Go Ahead Eagles',11500,'Paul Simonis'), 100646:('Sparta','Sparta Rotterdam',11000,'Dick Schreuder'),
  647:('Cambuur','SC Cambuur',10500,None), 650:('ADO Den Haag',None,15000,None), 1907:('Willem II',None,14500,None), 1915:('Groningen','FC Groningen',22600,'Dick Lukkien'),
  100638:('Telstar','SC Telstar',3100,None),
  # ---- Belgian Pro League
  229:('Anderlecht','RSC Anderlecht',22500,'David Hubert'), 230:('Antwerp','Royal Antwerp FC',16100,None), 231:('Club Brugge',None,29100,'Nicky Hayen'),
  232:('Standard','Standard Liège',27700,None), 670:('Charleroi','Sporting Charleroi',15000,None), 673:('Genk','KRC Genk',23700,None), 674:('Gent','KAA Gent',20000,None),
  680:('Sint-Truiden','Sint-Truidense VV',14600,None), 681:('Westerlo','KVC Westerlo',8000,None), 1750:('Cercle Brugge',None,29100,None),
  2014:('Union SG','Royale Union Saint-Gilloise',9400,None), 100081:('Kortrijk','KV Kortrijk',9400,None), 100087:('OH Leuven','Oud-Heverlee Leuven',10000,None),
  110724:('Mechelen','KV Mechelen',16700,None), 15005:('Zulte Waregem',None,12500,None), 132231:('La Louvière','RAAL La Louvière',8000,None),
  37:('Lommel',"Lommel SK",8000,None), 110913:('Beveren','Waasland-Beveren',8200,None),
  # ---- Süper Lig
  325:('Galatasaray',None,52200,'Okan Buruk'), 326:('Fenerbahçe',None,47800,None), 327:('Beşiktaş',None,42600,None), 436:('Trabzonspor',None,40800,'Fatih Tekke'),
  748:('Samsunspor',None,33900,None), 101014:('Başakşehir',None,17300,'Çağdaş Atan'), 101026:('Göztepe',None,19500,'Stanimir Stoilov'), 101033:('Konyaspor',None,42300,None),
  101037:('Rizespor','Çaykur Rizespor',15600,None), 110776:('Gaziantep','Gaziantep FK',33500,None), 111339:('Kasımpaşa',None,14200,None), 113142:('Alanyaspor',None,10100,None),
  131174:('Eyüpspor',None,14000,None), 101025:('Gençlerbirliği',None,20600,None), 101032:('Kocaelispor',None,34700,None), 749:('Erzurumspor','Erzurumspor FK',21000,None),
  132392:('Amed SK','Amed Sportif Faaliyetler',33000,None), 132868:('Çorum FK','Çorum FK',9000,None),
}
# Known stadiums of clubs outside the playable leagues (id -> capacity); everyone else gets a prestige-scaled estimate.
CAP_OTHER = {78:60400, 86:50800, 280:31000, 278:32500, 1884:16600, 393:28700, 191:30200, 254:28000, 266:19400, 267:18900, 1874:22000, 211:35100, 263:34000,
  900:31100, 896:38500, 10032:6300, 319:18000, 320:22500, 101059:31000, 101047:70000, 918:8300, 1516:12000, 819:38000, 873:41600, 1871:31900, 605:60000, 112139:25000,
  1879:87000, 1878:35000, 1882:30000, 1032:51000, 1880:48000, 1970:41000}
# Transfer-budget multipliers for clubs whose real finances do not match their squad strength (promoted / small-budget clubs).
BUDGET_MULT = {1800:0.5, 1952:0.5, 94:0.55, 106:0.8, 8:0.85, 1796:0.9}
# accented pool-club names that lost their accents in the raw EA labels
NAME_FIX = {110781:'Club León', 113134:'FC Juárez', 110150:'Querétaro FC', 112678:'Atlético San Luis', 111012:'Alianza Atlético', 114578:'Macará'}
SHORT_STRIP = ['1. FC ', '1. ', 'VfL ', 'VfB ', 'TSV ', 'FSV ', 'SpVgg ', 'AFC ', 'FC ', ' FC', 'CF ', ' CF', 'Club ', 'CD ', 'CA ', 'SC ', ' SC', 'SK ', ' SK', 'FK ', ' FK', 'AS ', 'SV ', 'KRC ', 'KAA ', 'KV ', 'KVC ', 'RC ', 'RCD ']

SHORT_BY_NAME = {'Barcelona SC':'Barcelona SC', 'Nacional':'Nacional (URU)', 'Sporting Cristal':'Sp. Cristal', 'Atlético San Luis':'Atl. San Luis', 'Atlético Tucumán':'Atl. Tucumán', 'Club Atlético Gimnasia y Esgrima':'Gimnasia (J)',
  'Asociación Atlética Estudiantes':'Estudiantes (BA)', 'Alianza Atlético':'Alianza Atl.', 'Wuhan Three Towns':'Wuhan 3 Towns', 'Qingdao W. Coast':'Qingdao', 'Shanghai Shenhua':'Shenhua',
  'Shanghai Port FC':'Shanghai Port', 'En Avant Guingamp':'Guingamp', 'Dijon Football Côte d’Or':'Dijon', 'FC Corvinul 1921 Hunedoara':'Corvinul', 'TSG Hoffenheim II':'Hoffenheim II',
  'SG Sonnenhof Großaspach':'Großaspach', 'FC Würzburger Kickers':'Würzburger K.', 'Clermont Foot 63':'Clermont', 'Grenoble Foot 38':'Grenoble', 'AS Nancy Lorraine':'Nancy',
  'Gimnasia':'Gimnasia (LP)', 'Arminia Bielefeld':'Bielefeld', 'Shandong Taishan':'Shandong', 'Minnesota United':'Minnesota Utd'}

def auto_short(name):
  """Short display name (max 15 chars) for clubs without a hand-written entry; cuts only at word boundaries."""
  if name in SHORT_BY_NAME: return SHORT_BY_NAME[name]
  s = name
  for a in SHORT_STRIP:
    if a.startswith(' '):
      if s.endswith(a): s = s[:-len(a)]
    elif s.startswith(a) and len(s) > len(a) + 3: s = s[len(a):]
  s = s.strip()
  if len(s) <= 15: return s
  if ' ' not in s and '-' in s: return s.split('-')[0]
  words = s.split(' ')
  while len(' '.join(words)) > 15 and len(words) > 1: words.pop()
  s2 = ' '.join(words)
  return s2 if len(s2) >= 4 else s[:14].rstrip()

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

def group_order(g):
  lid = int(g['id'])
  return (0 if lid in LEAGUES else 1 if lid in (1003, 1014) else 2, lid)
male_groups = sorted([g for g in team_groups if g['gender']['id'] == 0 and int(g['id']) not in DROP_EA_LEAGUES], key=group_order)
team_league, team_name = {}, {}
for g in male_groups:                      # one league per club: first (highest priority) group wins
  lid = int(g['id'])
  for t in g['teams']:
    if t['id'] in team_league: continue
    team_league[t['id']] = lid; team_name[t['id']] = NAME_FIX.get(t['id'], t['label'])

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
for g in male_groups:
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
    tid = t['id']
    if team_league.get(tid) != lid or any(c['id'] == tid for c in clubs): continue   # duplicate listing / club kept in a higher-priority league
    ovrs = sorted(club_players.get(tid, []), reverse=True)
    if len(ovrs) < 11: continue
    L['clubIds'].append(tid)
    top = ovrs[:16]; strength = sum(top) / len(top)
    nm = NAME_FIX.get(tid) or RENAME.get(t['label'], t['label'])
    if tid in CLUBS and CLUBS[tid][1]: nm = CLUBS[tid][1]
    clubs.append(dict(id=tid, name=nm, leagueId=code, country=country, strength=round(strength, 2), nPlayers=len(ovrs)))

# Belgian Pro League has 16 clubs: the two weakest of the data set's 18 go to the Challenger Pro League pool
bel = leagues['BEL1']; cby = {c['id']: c for c in clubs}
bel['clubIds'].sort(key=lambda i: -cby[i]['strength'])
drop = bel['clubIds'][16:]; bel['clubIds'] = bel['clubIds'][:16]
leagues['BEL2'] = dict(id='BEL2', name=EXTRA_POOL['BEL2'][0], country='Belgium', tier=2, kind='pool', clubIds=drop, eaId=0, tvPool=0, wageFactor=WAGE_POOL['BEL2'],
  reputation=35, startDate=None, promoteTo=None, relegateTo=None, relegationSpots=0, promotionSpots=0, playoff=False, europe=dict(ucl=0, uel=0, uecl=0),
  cupId=None, leagueCupId=None, superCupId=None, winterBreak=None)
for i in drop: cby[i]['leagueId'] = 'BEL2'

# prestige: squad strength mapped 55..88 -> 20..92, plus fame, plus league reputation pull
for c in clubs:
  L = leagues[c['leagueId']]; real = c['id'] in CLUBS
  base = (c['strength'] - 55) / (88 - 55) * 72 + 20
  fame = FAME.get(c['id'], 0)
  pres = base * 0.8 + L['reputation'] * 0.2 + fame
  c['prestige'] = int(max(5, min(99, round(pres))))
  if real: cap = CLUBS[c['id']][2]
  elif c['id'] in CAP_OTHER: cap = CAP_OTHER[c['id']]
  else: cap = int(round(max(3000, min(45000, 2500 + c['prestige'] ** 2 * 3.6 * (1.1 if L['tier'] == 1 else 0.8))), -2))
  c['capacity'] = cap
  c['ticketPrice'] = int(round(15 + c['prestige'] * 0.9 * (1.4 if c['leagueId'] == 'ENG1' else 1.0)))
  # budgets scale with league TV share + prestige (commercial pull)
  n = max(1, len(leagues[c['leagueId']]['clubIds']))
  tv_share = L['tvPool'] / n
  commercial = (c['prestige'] / 100) ** 3 * 520_000_000
  revenue = tv_share + commercial + c['capacity'] * c['ticketPrice'] * 22
  c['revenueEst'] = int(revenue)
  c['wageBudget'] = int(revenue * 0.58 * 0.62 / 52)      # provisional: overwritten below by the bill the game computes (bill x 1.2)
  c['balance'] = int(revenue * 0.25)
  share = 0.03 + 0.19 * max(0.0, (c['prestige'] - 40) / 60) ** 1.5       # transfer budget as a share of revenue: ~3% small clubs, ~20% elite
  tier_mult = 0.7 if L['tier'] > 1 else 1.0
  tb = revenue * share * tier_mult * BUDGET_MULT.get(c['id'], 1.0)
  c['transferBudget'] = int(round(max(250_000, min(tb, c['balance'] * 0.7)), -5))
  if real:
    sh, full, _, mgr = CLUBS[c['id']]
    c['short'] = sh
    if mgr: c['manager'] = mgr
  else:
    c['short'] = auto_short(c['name'])

leagues = {k: v for k, v in leagues.items() if v['clubIds']}

# ---- thin squads: every club gets >=18 players and >=2 GK. Extras are generated (deterministic), flagged with a 16th row element `true`.
import random, collections
GEN_QUOTA = ['GK', 'GK', 'CB', 'CB', 'CB', 'CB', 'LB', 'RB', 'CDM', 'CM', 'CM', 'CAM', 'LM', 'RM', 'LW', 'RW', 'ST', 'ST', 'ST', 'CM', 'CB', 'GK']
by_club = collections.defaultdict(list)
for r in players: by_club[r[11]].append(r)
by_pos = collections.defaultdict(list)
for r in players: by_pos[r[9]].append(r)
for k in by_pos: by_pos[k].sort(key=lambda r: (r[12], r[0]))
names = collections.defaultdict(lambda: ([], []))
for r in sorted(players, key=lambda r: r[0]):
  if r[1] and r[2]: names[r[4]][0].append(r[1]); names[r[4]][1].append(r[2])
next_id, n_gen = 8_000_000, 0
for c in sorted(clubs, key=lambda c: c['id']):
  sq = by_club[c['id']]
  gk = sum(1 for r in sq if r[9] == 'GK')
  if len(sq) >= 18 and gk >= 2: continue
  rnd = random.Random(c['id'] * 7919 + 13)
  natc = collections.Counter(r[4] for r in sq).most_common(1)[0][0]
  ovr_all = sorted((r[12] for r in sq), reverse=True)
  avg = sum(ovr_all) / len(ovr_all)
  have = collections.Counter(r[9] for r in sq)
  need = []
  for q in GEN_QUOTA:                      # fill the quota of positions the squad lacks first
    if have[q] > 0 and not (q == 'GK' and have['GK'] < 2): have[q] -= 1; continue
    need.append(q)
    if q == 'GK': have['GK'] += 1
  while len(sq) + len(need) < 18: need.append(rnd.choice(['CB', 'CM', 'ST', 'LW', 'RW', 'CDM', 'CAM', 'LB', 'RB']))
  if gk + need.count('GK') < 2: need.append('GK')
  while len(sq) + len(need) > 18 and any(q != 'GK' for q in need) and len(sq) + len(need) - 1 >= 18 and need.count('GK') + gk >= 2:
    need.pop()   # never exceed 18 by more than the GK fix requires
  for pos in need:
    tgt = int(max(40, round(avg - rnd.uniform(4, 9))))
    for w in (1, 2, 4, 8, 20):
      pool_ = [r for r in by_pos[pos] if abs(r[12] - tgt) <= w and r[11] != c['id']]
      if pool_: break
    d = rnd.choice(pool_)
    attrs = [max(10, min(99, a + rnd.randint(-2, 2))) for a in d[13]]
    f_, l_ = names[natc] if names[natc][0] else names[d[4]]
    y = rnd.choice([1994, 1996, 1998, 2000, 2001, 2002, 2003, 2004, 2005, 2006, 2007])
    born = f'{y:04d}-{rnd.randint(1, 12):02d}-{rnd.randint(1, 28):02d}'
    row = [next_id, rnd.choice(f_), rnd.choice(l_), '', natc, born, rnd.choice('RRRL'), 3, 2, pos, [], c['id'], d[12], attrs, [], True]
    next_id += 1; n_gen += 1
    players.append(row); sq.append(row); club_players.setdefault(c['id'], []).append(d[12])
  c['nPlayers'] = len(sq)
print('generated filler players', n_gen)

world = dict(nations={str(k): v for k, v in nations.items()}, leagues=list(leagues.values()), clubs=clubs)
os.makedirs(OUT, exist_ok=True)
json.dump(dict(attrKeys=ATTR_KEYS, players=players), open(os.path.join(OUT, 'players.json'), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
json.dump(world, open(os.path.join(OUT, 'world.json'), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'), indent=None)

# ---- wage budgets: take the value the game itself computes at start (contracts.initContracts: wage bill x 1.2) so the start screen matches
import subprocess
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
js = ("import fs from 'node:fs';import {newGame} from '%s/src/core/state.js';"
      "const d={players:JSON.parse(fs.readFileSync('%s/players.json')),world:JSON.parse(fs.readFileSync('%s/world.json'))};"
      "const G=newGame(d,{userClubId:1,seed:1});const o={};for(const c of Object.values(G.clubs))o[c.id]=c.wageBudget;process.stdout.write(JSON.stringify(o));") % (root, os.path.abspath(OUT), os.path.abspath(OUT))
try:
  wb = json.loads(subprocess.run(['node', '--input-type=module', '-e', js], capture_output=True, text=True, check=True, timeout=300).stdout)
  for c in clubs:
    if str(c['id']) in wb and wb[str(c['id'])] > 0: c['wageBudget'] = int(wb[str(c['id'])])
  json.dump(world, open(os.path.join(OUT, 'world.json'), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'), indent=None)
  print('wage budgets synced with game init')
except Exception as ex:
  print('WARNING: could not sync wage budgets with the game (node failed):', ex)
for k, L in sorted(leagues.items(), key=lambda kv: (kv[1]['kind'], kv[0])):
  print(f"{k:6} {L['kind']:9} {L['name'][:24]:24} clubs={len(L['clubIds'])}")
print('clubs', len(clubs), 'players', len(players))
