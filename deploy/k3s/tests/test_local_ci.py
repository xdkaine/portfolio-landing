"""Run the actual CI orchestration against disposable paths and a recording CLI."""
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

SCRIPT = Path(__file__).parents[1] / 'local-ci.py'


class LocalCITests(unittest.TestCase):
    def test_queued_install_keeps_lifecycle_scripts_and_defers_browser(self):
        env = dict(GITHUB_SHA='a'*40, GITHUB_REF_NAME='dev', LOCAL_CI_KEY='portfolio',
                   GITHUB_REF='refs/heads/dev', GITHUB_REPOSITORY='xdkaine/portfolio-landing')
        with (patch.dict(os.environ, env, clear=True),
              patch('sys.path', [str(SCRIPT.parent), *sys.path]),
              patch('sys.argv', [str(SCRIPT), '--stage', 'install']),
              patch.object(Path, 'home', return_value=Path('/home/ci')),
              patch('os.path.lexists', return_value=False),
              patch.object(Path, 'is_dir', return_value=True),
              patch('shutil.disk_usage') as usage,
              patch('subprocess.check_output', return_value=b'true'),
              patch('subprocess.run') as command):
            usage.return_value.free = 20 * 1024**3
            with self.assertRaises(SystemExit) as exit_code:
                runpy.run_path(str(SCRIPT), run_name='__main__')
            self.assertEqual(exit_code.exception.code, 0)
            self.assertEqual([call.args[0] for call in command.call_args_list],
                             [('python3', 'deploy/k3s/test_dev_queue.py'), ('npm', 'ci')])
            self.assertTrue(command.call_args.kwargs['check'])
            self.assertEqual(command.call_args.kwargs['env']['PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD'], '1')
            self.assertNotIn('PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD', os.environ)

    def exercise(self, failure=None, ownership='nested'):
        calls = []
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'portfolio').mkdir()

            def local_path(value):
                if value == '/srv/ci-artifacts':
                    return root
                return root / value

            def record(args, **kwargs):
                calls.append(list(args))
                if args == ('npm', 'ci'):
                    self.assertEqual(kwargs['env']['PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD'], '1')
                    self.assertEqual(kwargs['env']['PLAYWRIGHT_BROWSERS_PATH'], os.environ['PLAYWRIGHT_BROWSERS_PATH'])
                if args[:2] == ('npx', 'playwright'):
                    self.assertEqual(args, ('npx', 'playwright', 'install', '--only-shell', 'chromium'))
                    self.assertTrue(kwargs['check'])
                    self.assertEqual(os.getenv('PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD'), original_skip)
                if args[0] == 'openssl':
                    (root / args[args.index('-keyout') + 1]).touch()
                if args == ('npm', 'run', 'test:e2e'):
                    self.assertEqual(os.environ['PLAYWRIGHT_TEST_BASE_URL'], 'https://127.0.0.1:18089')
                if list(args[:3]) == ['docker', 'image', 'inspect']:
                    project = os.environ['PORTFOLIO_CI_PROJECT']
                    service = args[3][len(project)+1:].split(':')[0]
                    if ownership == 'foreign' and service == 'app':
                        return subprocess.CompletedProcess(args, 1)
                    labels = {'dev.phao.ci.project': project, 'dev.phao.ci.service': service}
                    builder = {'com.docker.compose.image.builder': 'classic'}
                    top, nested = builder, labels
                    if ownership == 'top':
                        top, nested = labels, {}
                    elif ownership == 'foreign':
                        nested = {**labels, 'dev.phao.ci.project': 'other'}
                    elif ownership == 'unlabeled':
                        nested = {}
                    elif ownership == 'conflict':
                        top = {**labels, 'dev.phao.ci.service': 'other'}
                    image = {'RepoTags': ['unrelated:keep', args[3]], 'Labels': top, 'Config': {'Labels': nested}}
                    return subprocess.CompletedProcess(args, 0, json.dumps([image]).encode())
                if failure and failure in args:
                    raise subprocess.CalledProcessError(1, args)

            original_skip = os.getenv('PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD')
            env = dict(GITHUB_SHA='a'*40, GITHUB_REF_NAME='dev', LOCAL_CI_KEY='portfolio')
            with (patch.dict(os.environ, env), patch('pathlib.Path', side_effect=local_path),
                  patch.object(Path, 'symlink_to'), patch('shutil.disk_usage') as usage,
                  patch('subprocess.check_output', return_value=b'true'),
                  patch('subprocess.run', side_effect=record)):
                usage.return_value.free = 20 * 1024**3
                if failure:
                    with self.assertRaises(subprocess.CalledProcessError):
                        runpy.run_path(str(SCRIPT))
                else:
                    runpy.run_path(str(SCRIPT))
                project = os.environ['PORTFOLIO_CI_PROJECT']
                self.assertRegex(project, r'^portfolio-ci-[0-9a-f]{32}$')

        compose = ['docker', 'compose', '-p', project, '-f', 'docker-compose.test.yml']
        commands = []
        removed = []
        for args in calls:
            if args[:2] == ['docker', 'compose']:
                self.assertEqual(args[:len(compose)], compose)
                commands.append(args[len(compose):])
            elif args[:2] == ['docker', 'image']:
                if args[2] != 'inspect':
                    self.assertEqual(args[:-1], ['docker', 'image', 'rm', '--no-prune'])
                    removed.append(args[-1])
            elif args[0] == 'docker':
                self.assertEqual(args[1], 'build')
                self.assertIn('NEXT_PUBLIC_SITE_URL=https://portfolio-dev.devops.home.phao.dev', args)
            self.assertNotIn('prune', args)
        self.assertEqual(['python3', 'deploy/k3s/submit-local.py'] in calls, failure is None)
        # The browser fixtures must be down before copying the migration layer.
        builds = [(i, a[a.index('--target') + 1]) for i, a in enumerate(calls) if a[:2] == ['docker', 'build']]
        if not failure or failure in ('deploy/k3s/package-local.py', 'portfolio-migrate:' + 'a'*40):
            self.assertEqual([target for _, target in builds], ['runner', 'migrate'])
            down = calls.index([*compose, 'down', '--volumes'])
            self.assertLess(builds[0][0], down)
            self.assertLess(down, builds[1][0])
        else:
            self.assertNotIn('migrate', [target for _, target in builds])
        if failure == 'lint':
            self.assertEqual(commands, [])
        else:
            expected_commands = [['up', '-d', '--wait', 'db']]
            if failure != 'up':
                expected_commands.append(['exec', '-T', 'db', 'createdb', '-U', 'xtomm', 'cms_test'])
                self.assertIn(['npx', 'prisma', 'migrate', 'deploy'], calls)
                self.assertIn(['npm', 'run', 'test:cms'], calls)
                if failure != 'test:cms':
                    install = ['npx', 'playwright', 'install', '--only-shell', 'chromium']
                    self.assertEqual(calls.count(install), 1)
                    self.assertLess(calls.index(['npm', 'run', 'test:cms']), calls.index(install))
                    if failure == '--only-shell':
                        self.assertNotIn(['npm', 'run', 'test:e2e'], calls)
                    else:
                        self.assertLess(calls.index(install), calls.index(['npm', 'run', 'test:e2e']))
                    expected_commands.append(['up', '--build', '-d', '--wait'])
            if failure in ('up', 'test:cms', '--only-shell', 'test:e2e'):
                expected_commands.append(['logs', '--tail=80'])
            self.assertEqual(commands[:-1], expected_commands)
            self.assertEqual(commands[-1], ['down', '--volumes'])
        expected = [] if failure in ('lint', 'down') or ownership not in ('nested', 'top') else [
            f'{project}-app:latest', f'{project}-db-setup:latest']
        self.assertEqual(removed, expected)
        return project

    def test_repeated_revision_uses_independent_disposable_projects(self):
        self.assertNotEqual(self.exercise(), self.exercise())

    def test_missing_or_foreign_images_are_never_removed(self):
        self.exercise(ownership='foreign')

    def test_builder_label_alone_cannot_prove_image_ownership(self):
        self.exercise(ownership='unlabeled')

    def test_top_level_ownership_must_agree_with_any_nested_owner(self):
        self.exercise(ownership='top')
        self.exercise(ownership='conflict')

    def test_failure_cleanup_cannot_target_another_run_or_submit(self):
        for failure in ('lint', 'up', 'test:cms', '--only-shell', 'test:e2e', 'down', 'build', 'portfolio-migrate:' + 'a'*40, 'deploy/k3s/package-local.py'):
            with self.subTest(failure=failure):
                self.exercise(failure)
