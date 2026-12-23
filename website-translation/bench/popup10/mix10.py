"""Runs the sealed web10.py mixed rounds with the gate's sample count supplied (5, as formal)."""
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'final10'))
import web10
real=web10.quiet
web10.quiet=lambda n=5:real(5)
web10.mix(sys.argv[1],int(sys.argv[2]))
