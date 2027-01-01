"""Offline checks for the dev archive and the existing import contract."""
from contextlib import chdir
import hashlib
import importlib.util
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location('pack', Path(__file__).resolve().parents[1] / 'package-local.py')
pack = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(pack)


class ArchiveTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.archive = self.root / 'app.tar.gz'
        self.image = 'portfolio-app:' + 'a' * 40
        self.config = self.blob(b'{}', 'application/vnd.docker.container.image.v1+json')
        self.layer = self.blob(pack.gzip.compress(b'layer'),
                               'application/vnd.docker.image.rootfs.diff.tar.gzip')
        self.manifest = {
            'mediaType': 'application/vnd.docker.distribution.manifest.v2+json',
            'schemaVersion': 2, 'config': self.config, 'layers': [self.layer, self.layer],
        }

    def blob(self, data, media_type):
        key = hashlib.sha256(data).hexdigest()
        (self.root / key).write_bytes(data)
        return {'digest': 'sha256:' + key, 'size': len(data), 'mediaType': media_type}

    def export(self):
        (self.root / 'manifest.json').write_text(json.dumps(self.manifest))
        pack.write_layout(self.root, self.image, self.config['digest'], self.archive)

    def test_keeps_exact_manifest_config_and_tag(self):
        self.export()
        with tarfile.open(self.archive, 'r:gz') as tar:
            self.assertEqual(len(tar.getnames()), len(set(tar.getnames())))
            index = json.load(tar.extractfile('index.json'))
            item, = index['manifests']
            self.assertEqual(item['annotations']['io.containerd.image.name'],
                             'docker.io/library/' + self.image)
            raw = tar.extractfile('blobs/sha256/' + item['digest'][7:]).read()
            self.assertEqual(raw, (self.root / 'manifest.json').read_bytes())
            self.assertEqual(tar.extractfile('blobs/sha256/' + self.config['digest'][7:]).read(), b'{}')

    def test_wrong_config(self):
        self.manifest['config'] = self.layer
        with self.assertRaises(ValueError):
            self.export()

    def test_same_size_corruption(self):
        path = self.root / self.layer['digest'][7:]
        path.write_bytes(b'x' * path.stat().st_size)
        with self.assertRaises(ValueError):
            self.export()

    def test_wrong_media_type(self):
        self.layer['mediaType'] = 'application/octet-stream'
        with self.assertRaises(ValueError):
            self.export()

    def test_reject_incomplete_swapped_or_untested_dev_tags(self):
        sha = 'a' * 40
        app, migrate = 'app=portfolio-app:' + sha, 'migrate=portfolio-migrate:' + sha
        with (patch.dict(pack.os.environ, GITHUB_REF_NAME='dev', GITHUB_SHA=sha),
              patch.object(pack, 'pack_dev') as export):
            for args in ([], [app], [app, app], [migrate, app], [app, migrate[:-1] + 'b']):
                with self.assertRaises(ValueError):
                    pack.main(args)
            export.assert_not_called()

    def run_pair(self, branch='dev', fail=None):
        sha = 'a' * 40
        args = ['app=portfolio-app:' + sha, 'migrate=portfolio-migrate:' + sha]
        release = self.root / 'release'
        release.mkdir()
        for name in ('app.tar.gz', 'migrate.tar.gz', 'release.json'):
            (release / name).write_bytes(b'previous')
        before = {name: {'Id': 'sha256:' + key * 64, 'Size': 300}
                  for name, key in zip(('app', 'migrate'), ('b', 'c'))}

        def write(image, info, archive):
            if fail == 'export' and 'migrate' in image:
                raise OSError('incomplete')
            archive.write_bytes(image.encode())

        ids = [before['app'], before['migrate'], before['app'], before['migrate']]
        if fail == 'identity':
            ids[2] = before['migrate']
        with (chdir(self.root), patch.dict(pack.os.environ, GITHUB_REF_NAME=branch, GITHUB_SHA=sha),
              patch.object(pack, 'inspect', side_effect=ids),
              patch.object(pack, 'pack_dev', side_effect=write) as local,
              patch.object(pack, 'pack_standard', side_effect=lambda i, a: write(i, None, a)) as standard):
            if fail:
                with self.assertRaises(OSError if fail == 'export' else RuntimeError):
                    pack.main(args)
                self.assertEqual(len(list(release.iterdir())), 3)
                self.assertTrue(all(f.read_bytes() == b'previous' for f in release.iterdir()))
                return
            pack.main(args)
            self.assertEqual((local.call_count, standard.call_count),
                             (2, 0) if branch == 'dev' else (0, 2))
        meta = json.loads((release / 'release.json').read_bytes())
        self.assertEqual((meta['branch'], meta['revision']), (branch, sha))
        self.assertEqual(set(meta['images']), {'app', 'migrate'})
        for name, item in meta['images'].items():
            blob = (release / (name + '.tar.gz')).read_bytes()
            self.assertEqual(blob.decode(), 'portfolio-' + name + ':' + sha)
            self.assertEqual(item, dict(image=blob.decode(), config=before[name]['Id'],
                                       size=len(blob), unpacked=300,
                                       sha256=hashlib.sha256(blob).hexdigest()))

    def test_both_archives_on_rerun(self):
        self.run_pair()

    def test_main_still_uses_docker_save(self):
        self.run_pair('main')

    def test_migration_export_failure_leaves_previous_pair(self):
        self.run_pair(fail='export')

    def test_changed_app_id_after_migration_fails_closed(self):
        self.run_pair(fail='identity')
