import sys, json
sys.path.insert(0, sys.argv[2])
from whop_api import call, env
variants = json.loads(env['WHOP_PLAN_VARIANTS'])
DESC = {
 "starter": "500 credits every month for any AI action: about 500 summaries or chat messages, 250 quizzes or 166 slide decks. Long PDFs and 500 MB of synced PDFs. Buy extra credits any time.",
 "pro": "1,500 credits every month for any AI action: about 1,500 summaries, 750 quizzes or 500 slide decks. 15 advanced models (GPT-5.4, Claude Sonnet 5.5 and more), 5 GB of synced PDFs, priority support.",
 "ultimate": "3,000 credits every month for any AI action: about 3,000 summaries, 1,500 quizzes or 1,000 slide decks. Every model including Claude Opus 5.5 and Fable 5.2, 20 GB of synced PDFs, priority support.",
}
only = sys.argv[3:] or list(DESC)
for plan in only:
    if plan not in variants: continue
    s, d = call('PATCH', f"/variants/{variants[plan]}", {"description": DESC[plan]})
    print(plan, variants[plan], s, d.get('description', d)[:80] if isinstance(d.get('description', d), str) else d)
    if s >= 300: break
