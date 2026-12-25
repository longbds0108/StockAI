"""Recalculates every average cost from the stock ledger, without any code of the application (read-only).

The database comes from libpq's variables (PGHOST, ...). Prints counts and ids of entries that differ; exits 1 if any does.
"""
import collections
import csv
import io
import subprocess
import sys


def q(sql):
    out = subprocess.run(["psql", "-X", "--csv", "-c", sql], capture_output=True, text=True)
    if out.returncode:
        sys.exit("the database could not be read")
    return list(csv.DictReader(io.StringIO(out.stdout)))


def rnd(n, d):  # half away from zero
    s = -1 if n < 0 else 1
    return s * ((2 * abs(n) + d) // (2 * d))


E=q("select e.product_id,e.seq::int,e.basis,e.qty_delta::int qd,e.currency,e.value_delta vd,e.qty_after::int qa,e.value_after va,m.type::text t,m.delta::int md from inventory_cost_entries e left join inventory_movements m on m.id=e.movement_id order by 1,2")
C={r["product_id"]:r for r in q("select product_id,qty,value_minor,currency from inventory_costs")}
P=collections.defaultdict(list)
for r in E: P[r["product_id"]].append(r)
bad=avg=0
for pid,rows in P.items():
    qty,val=0,0
    for i,r in enumerate(rows,1):
        if int(r["seq"])!=i: bad+=1; print("gap",pid,i)
        if r["t"]=="" : val=int(r["va"]); qty=int(r["qa"]); continue
        if r["qd"]!=r["md"]: bad+=1; print("qty",pid,i)
        d=int(r["qd"]); vd=None if r["vd"]=="" else int(r["vd"])
        if r["basis"]=="AVERAGE" and val is not None and qty>0:
            want=rnd(val*d,qty) if d>0 else (-val if -d==qty else -rnd(val*-d,qty)); avg+=1
            if vd!=want: bad+=1; print("average",pid,i,r,want)
        qty+=d
        val=None if r["va"]=="" else (int(r["va"]) if val is None or vd is None else val+vd)
        if qty!=int(r["qa"]) or (val is None)!=(r["va"]=="") or (val is not None and val!=int(r["va"])): bad+=1; print("state",pid,i,r,qty,val)
    c=C[pid]
    if qty!=int(c["qty"]) or ("" if val is None else str(val))!=c["value_minor"]: bad+=1; print("cache",pid)
n=q("select count(*) n, count(*) filter (where net_minor<>gross_minor-discount_minor or (sale_id is not null and gross_minor<>unit_price_minor*qty)) bad from sale_amounts")[0]
x=q("select (select count(*) from sale_amounts a join daily_sales d on d.id=a.sale_id where a.store_id<>d.store_id or a.product_id<>d.product_id or a.qty<>d.qty) + (select count(*) from inventory_cost_entries e join inventory_movements m on m.id=e.movement_id where e.store_id<>m.store_id or e.product_id<>m.product_id) as n")[0]
print(f"{len(P)} products, {len(E)} cost entries, {avg} averages recalculated, {n['n']} amounts; differences {bad}, wrong amounts {n['bad']}, rows crossing stores {x['n']}")
sys.exit(1 if bad or n["bad"] != "0" or x["n"] != "0" else 0)
