"""PyInstaller entry point for the packaged backend."""
import os, sys
from pathlib import Path
here = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(here.parent))
from src.backend.main import run
if __name__ == "__main__":
    run()
