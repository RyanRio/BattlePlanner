import json,re,sys,os
D=sys.argv[1]
def L(n):
    d=json.load(open(os.path.join(D,n),encoding='utf-8'))
    return d['entries'] if isinstance(d,dict) and 'entries' in d else d
name=L('lsd_passive_skill_name.json'); nparts=L('lsd_passive_skill_name_parts.json')
desc=L('lsd_passive_skill_description.json'); dparts=L('lsd_passive_skill_description_parts.json')
num=L('lsd_passive_skill_and_move_number.json'); tags=L('lsd_tag_name_with_prepositions.json')
moves=L('lsd_move_name.json'); digit=L('slim_digit.json')
def params(i): 
    a=list(digit.get(str(i),[])); a+= [None]*(25-len(a)); return a
def setp(i,s):
    pa=params(i)
    for b in re.findall(r'\[[^\]\[]*\]',s):
        typ=re.match(r'\[(.*?):',b); 
        if not typ: continue
        typ=typ.group(1); sub=re.search(r':(\S*)',b).group(1)
        p={'Idx':0,'Ref':0}; p.update(dict(re.findall(r'(\w+)="([^"]*)"',b)))
        v=''
        if typ=='Digit': v=num.get(str(pa[int(p['Idx'])]),'?')
        elif typ=='Name':
            if sub=='ReferencedMessageTag': v=tags.get(str(pa[int(p['Idx'])]),'?')
            elif sub=='MoveId': v=moves.get(p['Idx'],'?')
            elif sub=='PassiveSkillId': v=pname(p['Idx'])
        elif typ in ('DE','EN','ES','FR','IT'):
            ref=pa[int(p['Ref'])]
            try: v=p.get('P') if float(ref)>1 else p.get('S')
            except: v=p.get('S')
        s=s.replace(b,v or '',1)
    return s
def pname(i):
    s=name.get(str(i))
    if s is None: return None
    while True:
        m=re.search(r'\[Name:PassiveSkillNameParts Idx="(\w+)" \]',s)
        if not m: break
        s=s.replace(m.group(0),nparts.get(m.group(1),'?'),1)
        s=re.sub(r'\[Name:PassiveSkillNameDigit \]',str(int(i)-int(m.group(1))),s,count=1)
    return setp(i,s)
def pdesc(i):
    s=desc.get(str(i))
    if s is None: return None
    while True:
        m=re.search(r'\[Name:PassiveSkillDescriptionPartsIdTag Idx="(\w+)" \]',s)
        if not m: break
        s=s.replace(m.group(0),dparts.get(m.group(1),'?'),1)
    return setp(i,s)
def nameParts(i):
    m=re.search(r'Idx="(\w+)"',name.get(str(i),'')); return m.group(1) if m else None
