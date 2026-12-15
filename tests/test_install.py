import contextlib
import importlib.util
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('chat_install', Path(__file__).resolve().parents[1]/'scripts/install.py')
install = importlib.util.module_from_spec(spec)
spec.loader.exec_module(install)

class InstallTests(unittest.TestCase):
    def invoke(self, home, *flags):
        with patch.object(sys, 'argv', ['install.py', '--home', str(home), *flags]), \
             patch.object(install, 'cli', return_value='/fake/herdr-app'), \
             patch.object(install, 'run'), contextlib.redirect_stdout(io.StringIO()):
            return install.main()

    def test_diagram_note_names_merman_or_how_to_install_it(self):
        out=io.StringIO()
        with patch.object(install, 'merman', return_value='/bin/merman-cli'), contextlib.redirect_stdout(out):
            install.diagram_note()
        self.assertIn('found at /bin/merman-cli', out.getvalue())
        out=io.StringIO()
        with patch.object(install, 'merman', return_value=None), contextlib.redirect_stdout(out):
            install.diagram_note()
        self.assertIn(f'/download/v{install.MERMAN}/merman-cli-installer.sh | sh', out.getvalue())
        self.assertIn(f'cargo install merman-cli --version {install.MERMAN} --locked', out.getvalue())

    def test_dry_run_does_not_write(self):
        with tempfile.TemporaryDirectory() as tmp:
            home=Path(tmp)/'home'
            self.assertEqual(self.invoke(home),0)
            self.assertFalse(home.exists())

    def test_update_backs_up_code_and_preserves_sessions_and_conflicting_keys(self):
        with tempfile.TemporaryDirectory() as tmp:
            home=Path(tmp)
            code=home/'mods/chat-pane/main.js';code.parent.mkdir(parents=True)
            code.write_text('old header')
            keys=home/'keys.json';original=json.dumps({'global':{'cmd-shift-n':'space.new','secondary-shift-n':'space.new'}})
            keys.write_text(original)
            state=home/'shared.json';state.write_text('{"private":"keep"}')
            self.assertEqual(self.invoke(home,'--update'),0)
            self.assertEqual(keys.read_text(),original)
            self.assertEqual(state.read_text(),'{"private":"keep"}')
            backup=list((home/'backups').iterdir())[0]
            self.assertEqual((backup/'mods/chat-pane/main.js').read_text(),'old header')
            self.assertEqual(code.read_bytes(),(install.ROOT/'mods/chat-pane/main.js').read_bytes())
            self.assertEqual(self.invoke(home,'--diagnose'),0)

    def test_diagnosis_detects_partial_updates(self):
        with tempfile.TemporaryDirectory() as tmp:
            home=Path(tmp)
            self.invoke(home,'--update')
            (home/'mods/chat-pane/main.js').write_text('outdated')
            self.assertEqual(self.invoke(home,'--diagnose'),1)

    def test_diagnosis_accepts_runtime_border_changes_but_requires_header_routing(self):
        with tempfile.TemporaryDirectory() as tmp:
            home=Path(tmp)
            self.invoke(home,'--update')
            p=home/'layouts/chat.json';layout=json.loads(p.read_text())
            def change(node):
                content=node.get('content',{})
                if content.get('tab')=='active':
                    content['pane']['focus']['color']='accent'
                    content['pane']['header']['content']['mod']='pane'
                for child in node.get('children',[]):change(child)
            change(layout);p.write_text(json.dumps(layout))
            self.assertEqual(self.invoke(home,'--diagnose'),1)

    def test_fresh_install_and_update_never_contact_core_documents(self):
        with tempfile.TemporaryDirectory() as tmp, \
             patch.object(install.subprocess, 'run', side_effect=AssertionError('unexpected direct core call')):
            home=Path(tmp)
            self.assertEqual(self.invoke(home,'--install'),0)
            self.assertTrue((home/'layouts/chat.json').exists())
            self.assertEqual(self.invoke(home,'--update'),0)
            allowed = set(map(str, install.files())) | {'keys.json'}
            for snapshot in (home/'backups').iterdir():
                for path in snapshot.rglob('*'):
                    if path.is_file(): self.assertIn(str(path.relative_to(snapshot)), allowed)

    def test_fresh_install_refuses_existing_mod_names(self):
        with tempfile.TemporaryDirectory() as tmp:
            home=Path(tmp)
            target=home/'mods/chat';target.mkdir(parents=True)
            marker=target/'main.js';marker.write_text('keep this')
            with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                self.invoke(home,'--install')
            self.assertEqual(marker.read_text(),'keep this')

if __name__ == '__main__':
    unittest.main()
