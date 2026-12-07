import os, sys, tempfile
from pathlib import Path
os.environ["STUDIO_DATA_DIR"] = tempfile.mkdtemp(prefix="studio-test-")
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
