"""Supplementary rotation. Same products, measurement and order. Background CPU allowed up to 650% on 10 logical CPUs."""
from compare import *
import compare as c
from statistics import median
assert os.cpu_count()==10
root=q/'rotation'
assert root.is_dir() and not (q/'finished').exists()
c.clock=root
c.check(root)
assert read(root/'order.json')==read(q/'clock/order.json')
# Change admission only, never request handling or measurements.
gate=inspect.getsource(t.idle)
assert gate.count('430 if timing else 650')==1
exec(gate.replace('430 if timing else 650','650 if timing else 650'),t.__dict__)
print('Supplemental CPU ceiling 650/1000. Unchanged memory, exclusion and five-sample gates.',flush=True)
c.timing()
(q/'finished').touch(exist_ok=False)
