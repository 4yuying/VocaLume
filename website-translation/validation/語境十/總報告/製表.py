#!/usr/bin/env python3
"""讀一個研究資料夾，輸出 Markdown 表格與選版判定。只讀檔，不修改任何資料。

用法：
  python3 -B 製表.py 研究資料夾
  python3 -B 製表.py 研究資料夾 --只 判定 品質 速度
  python3 -B 製表.py 研究資料夾 --排除輪 2 3      （另列排除這些輪次後的中位數）

版本名稱、欄位和順序都由檔案讀出。版本對應的組別來自 解盲.json 和
測速/封存順序.json 的角色代號，不靠名稱猜測。缺檔或空白一律寫「缺資料」，不補零。
結束碼：0 正常；1 重算結果與既有檔案不符或檔案損壞；2 參數錯誤。
"""
import argparse, contextlib, csv, hashlib, io, json, re, sys
from collections import OrderedDict
from pathlib import Path
from statistics import median

GROUPS = OrderedDict([('v7', 'A'), ('b', 'B'), ('c', 'C'), ('sak', 'D')])  # 研究流程的角色代號
MISSING = '缺資料'
LANGS = {'en': '英文', 'ja': '日文'}
SECTIONS = ['判定', '完整性', '測次', '品質', '逐句', '速度', 'Q8', '冷啟動', '記憶體']
MIN_ROUNDS = 3  # 開始前紀錄：至少三輪交錯
problems = []   # 不符或損壞
gaps = []       # 缺檔、缺值


def bad(text):
    if text not in problems:
        problems.append(text)


def gap(text):
    if text not in gaps:
        gaps.append(text)


def say(*lines):
    for line in lines:
        print(line)


def cell(v):
    if v is None or v == '':
        return MISSING
    if isinstance(v, float):
        v = f'{v:.1f}'.rstrip('0').rstrip('.')
    return str(v).replace('|', '\\|').replace('\n', '<br>')


def signed(v):
    if v is None:
        return MISSING
    body = cell(float(abs(v)))
    return '0' if v == 0 else ('+' if v > 0 else '−') + body


def table(head, rows, left=1):
    say('|' + '|'.join(cell(h) for h in head) + '|')
    say('|' + '|'.join('---' if i < left else '---:' for i in range(len(head))) + '|')
    for r in rows:
        say('|' + '|'.join(cell(v) for v in r) + '|')
    say('')


class Study:
    def __init__(self, folder):
        self.P = folder

    def tsv(self, name):
        f = self.P / name
        if not f.is_file():
            gap(name)
            return None
        with f.open(encoding='utf-8', newline='') as fp:
            rows = [r for r in csv.reader(fp, delimiter='\t') if r]
        if len(rows) < 2:
            bad(f'{name} 沒有資料列')
            return None
        wrong = [i for i, r in enumerate(rows[1:], 2) if len(r) != len(rows[0])]
        if wrong:
            bad(f'{name} 第 {wrong[0]} 列的欄數與標題不同')
            return None
        return rows

    def json(self, name):
        f = self.P / name
        if not f.is_file():
            gap(name)
            return None
        try:
            return json.loads(f.read_text(encoding='utf-8'))
        except ValueError:
            bad(f'{name} 不是有效的 JSON')
            return None


def number(text, where):
    if text in ('', 'None', None):
        return None
    try:
        return float(text)
    except ValueError:
        bad(f'{where} 不是數字：{text}')
        return None


def middle(values):
    return float(median(values)) if values and None not in values else None


# ---------- 品質 ----------

def quality(st):
    """從逐句對照重算分數，並用匿名評分與解盲順序找出每欄的組別。"""
    rows = st.tsv('逐句對照.tsv')
    if not rows:
        return None
    head = rows[0]
    names = [h[:-2] for h in head if h.endswith('評分') and h != '盲評理由']
    if any(n + '譯文' not in head for n in names) or '語言' not in head or '段' not in head:
        bad('逐句對照.tsv 的欄位不完整')
        return None
    body = rows[1:]
    score = {n: [r[head.index(n + '評分')] for r in body] for n in names}
    text = {n: [r[head.index(n + '譯文')] for r in body] for n in names}
    for n in names:
        for r, s in zip(body, score[n]):
            if not re.fullmatch('[01]{3}', s):
                bad(f'逐句對照.tsv 第 {r[0]} 段「{n}」的評分不是三位 0／1：{s!r}')
                return None
    q = dict(names=names, head=head, body=body, score=score, text=text, role={}, totals=OrderedDict())
    roles = match_roles(st, q)
    if roles:
        q['role'] = roles
    lang = [r[head.index('語言')] for r in body]
    q['lang'] = lang
    ref = next((n for n, k in q['role'].items() if k == 'sak'), None)
    q['ref'] = ref
    for l in dict.fromkeys(lang):
        pick = [i for i, v in enumerate(lang) if v == l]
        for n in names:
            v = [score[n][i] for i in pick]
            sem = [int(s[0]) + int(s[1]) for s in v]
            nat = [int(s[2]) for s in v]
            t = dict(n=len(pick), sem=sum(sem), nat=sum(nat), full=sem.count(2), none=sem.count(0))
            if ref:
                w = [score[ref][i] for i in pick]
                sem2 = [int(s[0]) + int(s[1]) for s in w]
                nat2 = [int(s[2]) for s in w]
                win = lambda a, b: [sum(x > y for x, y in zip(a, b)), sum(x < y for x, y in zip(a, b)),
                                    sum(x == y for x, y in zip(a, b))]
                t['semcmp'], t['natcmp'] = win(sem, sem2), win(nat, nat2)
                t['same'] = sum(text[n][i] == text[ref][i] for i in pick)
            q['totals'][l, n] = t
    check_scores(st, q)
    return q


def match_roles(st, q):
    key, marks, anon = st.json('解盲.json'), st.tsv('匿名評分.tsv'), st.tsv('匿名逐段.tsv')
    if not (key and marks and anon):
        return None
    if not (len(key) == len(marks) - 1 == len(anon) - 1 == len(q['body'])):
        bad('解盲.json、匿名評分.tsv、匿名逐段.tsv、逐句對照.tsv 的段數不同')
        return None
    first = anon[0].index('要點二') + 1  # 匿名譯文從要點二之後開始
    roles = list(dict.fromkeys(k for order in key for k in order))
    seen = {k: [] for k in roles}
    for order, m, a in zip(key, marks[1:], anon[1:]):
        if sorted(order) != sorted(roles):
            bad('解盲.json 有段落缺少組別')
            return None
        for j, k in enumerate(order):
            seen[k].append((a[first + j], m[1 + j]))
    out = {}
    for n in q['names']:
        own = list(zip(q['text'][n], q['score'][n]))
        hits = [k for k in roles if seen[k] == own]
        if len(hits) != 1:
            bad(f'逐句對照的「{n}」在解盲資料中對應到 {len(hits)} 個組別，無法確認身分')
            return None
        out[n] = hits[0]
    if len(set(out.values())) != len(out):
        bad('有兩個版本對應到同一個組別')
        return None
    return out


def check_scores(st, q):
    rows = st.tsv('分數.tsv')
    if not rows:
        return
    head = rows[0]
    for r in rows[1:]:
        t = q['totals'].get((r[0], r[1]))
        if t is None:
            bad(f'分數.tsv 的 {r[0]}「{r[1]}」不在逐句對照中')
            continue
        want = [t['sem'], t['nat'], t['full'], t['none']]
        if 'semcmp' in t:
            want += t['semcmp'] + t['natcmp']
            if len(head) > 12:
                want.append(t['same'])
        if [int(v) for v in r[2:2 + len(want)]] != want:
            bad(f'分數.tsv 的 {r[0]}「{r[1]}」與逐句對照重算的結果不同：{r[2:]}／{want}')
        full = {'語意': 2 * t['n'], '自然度': t['n']}
        for h in head[2:4]:
            m = re.fullmatch(r'(語意|自然度) (\d+)', h)
            if m and int(m[2]) != full[m[1]]:
                bad(f'分數.tsv 的滿分「{h}」與段數不符')
    if len(rows) - 1 != len(q['totals']):
        bad('分數.tsv 的列數與逐句對照不同')
    q['checked'] = True


def tag(name, role):
    g = GROUPS.get(role)
    if not g or re.match(rf'{g}(\s|$)', name):
        return name
    return f'{g}（{name}）'


def show_quality(q):
    say('## 匿名盲測評分', '')
    if not q:
        say(f'{MISSING}：逐句對照.tsv 等評分檔', '')
        return
    out = []
    for (l, n), t in q['totals'].items():
        r = q['totals'].get((l, q['ref'])) if q['ref'] else None
        show = lambda c: f'{c[0]}／{c[1]}／{c[2]}' if c else None
        self_ref = n == q['ref']
        out.append([LANGS.get(l, l), tag(n, q['role'].get(n)), f"{t['sem']}／{2 * t['n']}",
                    f"{t['nat']}／{t['n']}", t['full'], t['none'],
                    '—' if self_ref else signed(t['sem'] - r['sem']) if r else None,
                    '—' if self_ref else signed(t['nat'] - r['nat']) if r else None,
                    '—' if self_ref else show(t.get('semcmp')), '—' if self_ref else show(t.get('natcmp')),
                    '—' if self_ref else t.get('same')])
    table(['語言', '版本', '語意', '自然度', '兩要點皆對', '兩要點皆錯', '語意差', '自然度差',
           '語意高／低／平', '自然度高／低／平', '同文段數'], out, 2)
    say('「差」是該版本減 Sakutto，負數代表落後。', '')


def show_lines(q):
    say('## 英日文逐句翻譯對照', '')
    if not q:
        say(f'{MISSING}：逐句對照.tsv', '')
        return
    h = q['head']
    get = lambda r, k: r[h.index(k)] if k in h else None
    for l in dict.fromkeys(q['lang']):
        say(f'### {LANGS.get(l, l)}', '')
        rows = []
        for i, r in enumerate(q['body']):
            if q['lang'][i] != l:
                continue
            groups = OrderedDict()
            for n in q['names']:
                groups.setdefault((q['score'][n][i], q['text'][n][i]), []).append(tag(n, q['role'].get(n)))
            said = '<br>'.join(f"**{'、'.join(v)}**〔{s}〕{t.replace('|', chr(92) + '|')}" for (s, t), v in groups.items())
            points = '；'.join(filter(None, (get(r, '要點一'), get(r, '要點二'))))
            rows.append([r[0], get(r, '原文'), points, said, get(r, '盲評理由')])
        say('|段|原文|語意要點|譯文〔評分〕|評閱理由|', '|---:|---|---|---|---|')
        for r in rows:
            say('|' + '|'.join([cell(r[0]), cell(r[1]), cell(r[2]), r[3], cell(r[4])]) + '|')
        say('')
    say('評分三碼依序是要點一、要點二、自然度。譯文與評分都相同的版本合併列出。',
        '評閱理由裡的「第一種」「A」等是匿名順序，不是上面的版本代號。', '')


# ---------- 速度 ----------

def speed(st, folder, need_order=True):
    rows = st.tsv(f'{folder}/逐趟.tsv')
    if not rows:
        return None
    head = rows[0]
    if any(k not in head for k in ('輪', '版本', '測次')):
        bad(f'{folder}/逐趟.tsv 缺少輪、版本或測次欄')
        return None
    meta = {'輪', '順序', '版本', '測次', '有效', '原因'}
    cols = [h for h in head if h not in meta]
    at = {h: i for i, h in enumerate(head)}
    runs, order, dropped = {}, [], []
    for r in rows[1:]:
        n, rnd = r[at['版本']], r[at['輪']]
        if '有效' in at and r[at['有效']] != 'True':
            dropped.append((r[at['測次']], r[at['原因']] if '原因' in at else ''))
            continue
        if n not in runs:
            runs[n] = OrderedDict()
            order.append(n)
        if rnd in runs[n]:
            bad(f'{folder}/逐趟.tsv 的「{n}」第 {rnd} 輪重複')
            return None
        runs[n][rnd] = dict(key=r[at['測次']], **{c: number(r[at[c]], f'{folder}/逐趟.tsv {r[at["測次"]]} {c}') for c in cols})
    s = dict(folder=folder, cols=cols, runs=runs, names=order, role={}, dropped=dropped)
    listing = st.json(f'{folder}/封存順序.json') if need_order else None
    if listing:
        role = {v['label']: v['role'] for v in listing if v.get('accepted')}
        for n in order:
            found = {role.get(v['key']) for v in runs[n].values()}
            if len(found) != 1 or None in found:
                bad(f'{folder}：「{n}」的測次無法對應到唯一組別')
            else:
                s['role'][n] = found.pop()
        if set(role) != {v['key'] for n in order for v in runs[n].values()}:
            bad(f'{folder}：封存順序.json 與逐趟.tsv 的測次不同')
    first = next(iter(runs.values()), {})
    for n in order:
        if list(sorted(runs[n])) != list(sorted(first)):
            bad(f'{folder}：各版本的輪次不同，不能直接比較中位數')
    s['mid'] = {n: {c: middle([v[c] for v in runs[n].values()]) for c in cols} for n in order}
    s['ref'] = next((n for n, k in s['role'].items() if k == 'sak'), None)
    check_medians(st, s)
    # 某版本整欄空白是沒有這個項目；只空一部分則是資料不全
    s['absent'] = {(n, c) for n in order for c in cols if all(v[c] is None for v in runs[n].values())}
    for n in order:
        for c in cols:
            if (n, c) not in s['absent'] and s['mid'][n][c] is None:
                gap(f'{folder}/逐趟.tsv：「{n}」的 {c} 有空白輪次')
    return s


def check_medians(st, s):
    rows = st.tsv(f"{s['folder']}/中位數.tsv")
    if not rows:
        return
    head = rows[0]
    hits = 0
    for n in s['names']:
        col = next((h for h in (n, n + ' Q8') if h in head), None)
        if not col:
            bad(f"{s['folder']}/中位數.tsv 沒有「{n}」欄")
            continue
        seen = set()
        for r in rows[1:]:
            if r[0] not in s['cols']:
                bad(f"{s['folder']}/中位數.tsv 的「{r[0]}」不在逐趟.tsv")
                continue
            seen.add(r[0])
            old, new = number(r[head.index(col)], f"{s['folder']}/中位數.tsv {r[0]}"), s['mid'][n][r[0]]
            if (old is None) != (new is None) or (old is not None and abs(old - new) > 1e-6):
                bad(f"{s['folder']}：「{n}」的 {r[0]} 中位數不符，既有 {cell(old)}、重算 {cell(new)}")
            hits += 1
        if seen != set(s['cols']):
            bad(f"{s['folder']}/中位數.tsv 缺少項目：{'、'.join(c for c in s['cols'] if c not in seen)}")
    s['checked'] = hits


def value(s, n, c, v):
    return '無此項目' if (n, c) in s['absent'] else v


def show_speed(s, title, skip):
    say(f'## {title}', '')
    if not s:
        say(f'{MISSING}：逐趟.tsv', '')
        return
    names = s['names']
    label = [tag(n, s['role'].get(n)) for n in names]
    rounds = list(next(iter(s['runs'].values())))
    say(f"單位為 ms。輪次：{'、'.join(rounds)}。每格依輪次列出數值，粗體是中位數。", '')
    show = lambda n, c: value(s, n, c, '／'.join(cell(s['runs'][n][r][c]) for r in s['runs'][n]) + f" → **{cell(s['mid'][n][c])}**")
    table(['項目'] + label, [[c] + [show(n, c) for n in names] for c in s['cols']])
    if s['dropped']:
        say('不合格、未列入的測次：' + '；'.join(f'{k}（{w or "未註明原因"}）' for k, w in s['dropped']) + '。', '')
    if s['ref']:
        gap_table(s, names, s['mid'], '中位數減 Sakutto')
        for n in names:
            if n == s['ref']:
                continue
            behind(s, n)
        say('')
    else:
        say('這一批沒有可確認身分的 Sakutto，所以不列相對差。不可拿其他批次的 Sakutto 相減。', '')
    skip = [r for r in skip if r in rounds]
    if skip:
        left = [r for r in rounds if r not in skip]
        say(f"### 排除第 {'、'.join(skip)} 輪後的中位數", '')
        if not left:
            say('沒有剩下的輪次。', '')
            return
        mid = {n: {c: middle([v[c] for r, v in s['runs'][n].items() if r not in skip]) for c in s['cols']} for n in names}
        table(['項目'] + label, [[c] + [value(s, n, c, mid[n][c]) for n in names] for c in s['cols']])
        if s['ref']:
            gap_table(s, names, mid, '排除後的中位數減 Sakutto')


def diff(s, mid, n, c):
    a, b = mid[n][c], mid[s['ref']][c]
    return None if a is None or b is None else a - b


def gap_table(s, names, mid, title):
    others = [n for n in names if n != s['ref']]
    say(f'### {title}', '')
    rows = []
    for c in s['cols']:
        row = [c]
        for n in others:
            v = diff(s, mid, n, c)
            if (n, c) in s['absent'] or (s['ref'], c) in s['absent']:
                row.append('無法比較')
            else:
                row.append(f'**{signed(v)}**' if v is not None and v > 0 else signed(v))
        rows.append(row)
    table(['項目'] + [tag(n, s['role'].get(n)) for n in others], rows)
    say('正數代表比 Sakutto 慢，以粗體標出。', '')


def behind(s, n):
    slow, some = [], []
    for c in s['cols']:
        v = diff(s, s['mid'], n, c)
        pairs = [(r, x[c], s['runs'][s['ref']].get(r, {}).get(c)) for r, x in s['runs'][n].items()]
        lost = [r for r, a, b in pairs if a is not None and b is not None and a > b]
        if v is not None and v > 0:
            slow.append(f"{c} {signed(v)}（{len(lost)}／{len(pairs)} 輪較慢）")
        elif lost and v is not None:
            some.append(f"{c}（第 {'、'.join(lost)} 輪）")
    say(f"- **{tag(n, s['role'].get(n))}：** 中位數落後 {'；'.join(slow) if slow else '無'}。"
        f"中位數未落後、但有單輪較慢：{'；'.join(some) if some else '無'}。")


# ---------- 判定 ----------

def is_timed(c):
    """選版規則所附說明列的首段、首屏、整頁、冷啟動。其餘是準備時間、分項或互動。"""
    return any(k in c for k in ('首段', '首屏', '全文'))


def quality_gap(q, role):
    """四項差距；資料不全回傳 None。"""
    who = {k: n for n, k in q['role'].items()} if q else {}
    if role not in who or 'sak' not in who:
        return None
    out = OrderedDict()
    for l in ('en', 'ja'):
        a, b = q['totals'].get((l, who[role])), q['totals'].get((l, who['sak']))
        if not a or not b:
            return None
        for k, t in (('sem', '語意'), ('nat', '自然度')):
            out[LANGS[l] + t] = a[k] - b[k]
    return out


def speed_result(s, role):
    """回傳（窄義是否全勝、廣義是否全勝、未勝項目），資料不足時第一項為 None。"""
    if not s or not s['ref']:
        return None, None, [f'{MISSING}：正式測速']
    n = next((n for n, k in s['role'].items() if k == role), None)
    if not n:
        return None, None, [f'{MISSING}：正式測速沒有這一組']
    if min(len(s['runs'][n]), len(s['runs'][s['ref']])) < MIN_ROUNDS:
        return None, None, [f'{MISSING}：少於 {MIN_ROUNDS} 輪']
    lost, narrow, hole = [], True, False
    timed = [c for c in s['cols'] if is_timed(c)]
    for c in s['cols']:
        if (n, c) in s['absent'] or (s['ref'], c) in s['absent']:
            if c in timed:
                hole = True
                lost.append(f'{c}（{MISSING}）')
            continue
        v = diff(s, s['mid'], n, c)
        if v is None:
            hole = True
            lost.append(f'{c}（{MISSING}）')
        elif v >= 0:
            lost.append(f'{c} {signed(v)} ms')
            narrow = narrow and c not in timed
    if hole or not timed:
        return None, None, lost
    return narrow, not lost, lost


def decide(q, s):
    """依開始前紀錄沿用的第九輪規則。回傳（結論, 說明列）。"""
    c, b = quality_gap(q, 'c'), quality_gap(q, 'b')
    why = []
    for g, d in (('C', c), ('B', b)):
        if d is None:
            why.append(f'{g}：{MISSING}，或這批資料沒有這一組，無法比較四項品質。')
        else:
            low = [f'{k} {signed(v)}' for k, v in d.items() if v < 0]
            why.append(f"{g}：四項與 D 的差為 " + '、'.join(f'{k} {signed(v)}' for k, v in d.items()) +
                       ('。落後：' + '、'.join(low) if low else '。四項都不低於 D') + '。')
    ok = lambda d: d is not None and min(d.values()) >= 0
    if ok(c):
        return '選 C', why
    if b is not None and not ok(b):
        if c is None:
            return f'無法判定（{MISSING}）', why
        return '未達標，不選版', why
    if b is None or c is None:
        return f'無法判定（{MISSING}）', why
    narrow, wide, lost = speed_result(s, 'b')
    text = '、'.join(lost) if lost else '無'
    if narrow is None:
        why.append(f'B 的速度：{text}。')
        return f'無法判定（{MISSING}）', why
    why.append(f'B 的速度中位數沒有勝過 D 的項目：{text}。')
    if wide:
        return '選 B', why
    if not narrow:
        return '未達標，不選版', why
    why.append('首段、首屏、整頁和冷啟動都勝過 D，只有準備時間、分項或互動項目沒有勝過。'
               '規則沒有寫明「各項」是否包含這些項目，須由人依事前紀錄裁定，程式不代為選擇。')
    return '須人工裁定（B 的「各項速度」範圍不明）', why


def show_verdict(q, s):
    say('## 選版判定', '')
    result, why = decide(q, s)
    if problems:
        say(f'**資料有 {len(problems)} 處不符，判定不成立。** 先處理文末列出的問題。僅供參考的計算結果：{result}。', '')
    else:
        say(f'**{result}**', '')
    for w in why:
        say('- ' + w)
    say('', '規則：C 四項都不低於 D 選 C；否則 B 四項都不低於 D，且各項正式速度中位數勝過 D，選 B；都不符合就是未達標。',
        '這裡只看盲測和測速。功能、版位與隱私驗收未通過，即使選出版本也不能整合。', '')
    return result


# ---------- 其他表 ----------

def show_seals(st):
    say('## 封存雜湊核對', '')
    rows = []
    for lock, pairs in (('題目封存.json', (('freeze', '候選封存.json'), ('material', '新文章.tsv'), ('json', '文章輸入.json'))),
                        ('盲評封存.json', (('questions', '題目封存.json'), ('anonymous', '匿名逐段.tsv'), ('key', '解盲.json'), ('inputs', '盲測順序.json'))),
                        ('評分封存.json', (('anonymous', '盲評封存.json'), ('scores', '匿名評分.tsv')))):
        d = st.json(lock)
        for k, name in pairs:
            f = st.P / name
            if not f.is_file():
                gap(name)
            if not d or k not in d or not f.is_file():
                rows.append([lock, name, MISSING, MISSING])
                continue
            h = hashlib.sha256(f.read_bytes()).hexdigest()
            if h != d[k]:
                bad(f'{lock} 記錄的 {name} 雜湊不符')
            rows.append([lock, name, f'`{h}`', '相符' if h == d[k] else '**不符**'])
    table(['封存檔', '對應檔案', 'SHA256', '結果'], rows, 4)


def show_attempts(st):
    say('## 全部測次', '')
    rows = st.tsv('全部測次.tsv')
    if not rows:
        say(f'{MISSING}：全部測次.tsv', '')
        return
    h = rows[0]
    keep = [i for i, c in enumerate(h) if 'SHA256' not in c]
    good = sum(r[h.index('有效')] == 'True' for r in rows[1:])
    say(f'共 {len(rows) - 1} 趟，{good} 趟有效，{len(rows) - 1 - good} 趟不合格。', '')
    show = lambda r, i: {'True': '有效', 'False': '**不合格**'}.get(r[i], r[i]) or '—'
    table([h[i] for i in keep], [[show(r, i) for i in keep] for r in rows[1:]], 4)


def show_cold(st, folder):
    say('## 冷啟動分項中位數', '')
    rows = st.tsv(f'{folder}/冷啟動.tsv')
    if not rows:
        say(f'{MISSING}：{folder}/冷啟動.tsv', '')
        return
    h, names = rows[0], list(dict.fromkeys(r[0] for r in rows[1:]))
    mid = {(n, c): middle([number(r[i], f'冷啟動.tsv {c}') for r in rows[1:] if r[0] == n]) for n in names for i, c in enumerate(h) if i > 1}
    old = st.tsv(f'{folder}/冷啟動中位數.tsv')
    if old:
        for r in old[1:]:
            for n in names:
                if n not in old[0] or (n, r[0]) not in mid:
                    bad(f'冷啟動中位數.tsv 的欄位與冷啟動.tsv 不同：{n}、{r[0]}')
                    continue
                a, b = number(r[old[0].index(n)], '冷啟動中位數.tsv'), mid[n, r[0]]
                if (a is None) != (b is None) or (a is not None and abs(a - b) > 1e-6):
                    bad(f'冷啟動中位數不符：{n} {r[0]}')
    empty = {(n, c) for (n, c), v in mid.items() if v is None and all(r[h.index(c)] == '' for r in rows[1:] if r[0] == n)}
    table(['階段 ms'] + names, [[c] + ['無紀錄' if (n, c) in empty else mid[n, c] for n in names] for c in h[2:]])


def show_memory(st, s, folder):
    say('## 記憶體使用量', '')
    rows, load = st.tsv(f'{folder}/記憶體.tsv'), st.tsv(f'{folder}/負載.tsv')
    col = next((c for c in load[0] if 'RSS' in c), None) if load else None
    if not rows or not col:
        say(f'{MISSING}：{folder}/記憶體.tsv 或 負載.tsv', '')
        return
    h, out = load[0], []
    for r in rows[1:]:
        v = [number(x[h.index(col)], f'負載.tsv {x[0]}') for x in load[1:] if x[h.index('版本')] == r[0]]
        m, old = middle(v), number(r[1], '記憶體.tsv')
        if (m is None) != (old is None) or (m is not None and abs(m - old) > 1e-6):
            bad(f'記憶體中位數不符：{r[0]}')
        none = all(x is None for x in v)
        out.append([r[0], '沒有對應數值' if none else '／'.join(cell(x) for x in v),
                    '無法比較' if none else m, '—' if none else min(x for x in v if x is not None),
                    '—' if none else max(x for x in v if x is not None)])
    table(['版本', '各輪 RSS 峰值 MiB', '中位數', '最低', '最高'], out)
    say('數值是桌面 App 程序群組的 RSS 取樣峰值，可能重複計入共享記憶體，也不等於 GPU 用量。',
        '瀏覽器內執行的版本沒有對應數值，不能據此比較誰較省記憶體。', '')


def main():
    ap = argparse.ArgumentParser(description='研究資料夾製表（只讀）')
    ap.add_argument('folder', type=Path, metavar='研究資料夾')
    ap.add_argument('--只', dest='only', nargs='+', choices=SECTIONS, default=SECTIONS, help='只印出指定段落')
    ap.add_argument('--排除輪', dest='skip', nargs='+', default=[], metavar='輪', help='另列排除這些輪次後的中位數')
    a = ap.parse_args()
    if not a.folder.is_dir():
        ap.error(f'找不到資料夾：{a.folder}')
    st, want = Study(a.folder.resolve()), a.only
    q = quality(st) if {'判定', '品質', '逐句'} & set(want) else None
    s = speed(st, '測速') if {'判定', '速度', '記憶體'} & set(want) else None
    jobs = [('完整性', lambda: show_seals(st)), ('測次', lambda: show_attempts(st)),
            ('品質', lambda: show_quality(q)), ('逐句', lambda: show_lines(q)),
            ('速度', lambda: show_speed(s, '每輪速度與中位數（正式測速）', a.skip)),
            ('Q8', lambda: show_speed(speed(st, '測速Q8', need_order=False), 'Q8 另測', a.skip)),
            ('冷啟動', lambda: show_cold(st, '測速')), ('記憶體', lambda: show_memory(st, s, '測速'))]
    body = io.StringIO()  # 先完成所有核對，判定才能反映發現的問題
    for name, job in jobs:
        if name in want or (name == '完整性' and '判定' in want):
            with contextlib.redirect_stdout(body if name in want else io.StringIO()):
                job()
    say(f'# 製表結果：{st.P.parent.name}／{st.P.name}', '')
    if '判定' in want:
        show_verdict(q, s)
    print(body.getvalue(), end='')
    say('## 核對結果', '')
    if q and q.get('checked'):
        say(f"- 分數：已由逐句對照重算 {len(q['totals'])} 列並與分數.tsv 比對。")
    if s and s.get('checked'):
        say(f"- 中位數：已由逐趟.tsv 重算 {s['checked']} 格並與中位數.tsv 比對。")
    say('- 不符或損壞：' + ('無。' if not problems else ''))
    for p in problems:
        say(f'  - {p}')
    say(f'- {MISSING}：' + ('無。' if not gaps else ''))
    for g in gaps:
        say(f'  - {g}')
    return 1 if problems else 0


if __name__ == '__main__':
    sys.exit(main())
