"""Run local regression gates and retain deployment packages on the artifact volume."""
from concurrent.futures import ThreadPoolExecutor
import json,pathlib,os,subprocess,shutil,tempfile,uuid
import sys
key=os.environ['LOCAL_CI_KEY'];rev=os.environ['GITHUB_SHA'];branch=os.environ['GITHUB_REF_NAME']
def run(*a,**kw):subprocess.run(a,check=True,**kw)

# A plain invocation remains the full single-slot pipeline.
stage = None
if __name__ == '__main__' and sys.argv[1:]:
 from dev_queue import stage_name
 stage = stage_name(sys.argv[1:])


def remove_test_images(project):
 # A single image may have several tags. Never remove by ID or by the first alias.
 for service in ('app','db-setup'):
  tag=f'{project}-{service}:latest'
  inspected=subprocess.run(['docker','image','inspect',tag],capture_output=True)
  if inspected.returncode:
   print('No verified disposable image for',tag,flush=True)
   continue
  image,=json.loads(inspected.stdout)
  # Docker and Podman may expose labels in different places. Require one consistent owner.
  sources=(image.get('Labels') or {}, (image.get('Config') or {}).get('Labels') or {})
  owners={(labels.get('dev.phao.ci.project'),labels.get('dev.phao.ci.service')) for labels in sources
          if 'dev.phao.ci.project' in labels or 'dev.phao.ci.service' in labels}
  if owners!={(project,service)}:
   print('Retaining image without matching Compose labels:',tag,flush=True)
   continue
  run('docker','image','rm','--no-prune',tag)
  print('Removed disposable test tag',tag,flush=True)

base=pathlib.Path('/srv/ci-artifacts')/key
assert base.is_dir(),'CI artifact volume is required'
if stage in (None, 'release'):
 output=base/'releases'/branch/rev;output.mkdir(parents=True,exist_ok=True)
 link=base/'release'
 if link.is_symlink():link.unlink()
 assert not link.exists();link.symlink_to(output)
 local=pathlib.Path('release')
 if local.is_symlink():local.unlink()
 if local.exists():local.rmdir()
 local.symlink_to(output)
assert subprocess.check_output(['docker','info','--format','{{.Host.Security.Rootless}}']).strip()==b'true'
assert shutil.disk_usage('/').free>10*1024**3,'Core disk reserve is required'
os.environ.update({'CI':'true','DATABASE_URL':'postgresql://dummy:dummy@localhost:5432/dummy','JWT_SECRET':'ci-only-session-secret-0123456789abcdef','TURNSTILE_SITE_KEY':'ci-site-key','TURNSTILE_SECRET_KEY':'ci-secret-key','npm_config_cache':str(base/'npm-cache'),'PLAYWRIGHT_BROWSERS_PATH':str(base/'browsers'),'PLAYWRIGHT_TEST_BASE_URL':'https://127.0.0.1:18089'})
if branch=='dev':os.environ.update({'NEXT_PUBLIC_SITE_URL':'https://portfolio-dev.devops.home.phao.dev','NEXT_PUBLIC_TURNSTILE_SITE_KEY':'1x00000000000000000000AA'})

def install_dependencies():
 # Only suppress the browser package's automatic download. Keep Prisma and
 # other install scripts, then provision the CI browser just before use.
 run('npm','ci',env={**os.environ,'PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD':'1'})

if stage == 'install':
 run('python3','deploy/k3s/test_dev_queue.py')
 install_dependencies()
 sys.exit(0)

def checks():
 if branch=='dev':
  with ThreadPoolExecutor(max_workers=1) as pool:
   types = pool.submit(run, 'npx', 'tsc', '--noEmit')
   run('npm','run','lint')
   types.result()
 else:
  run('npx','tsc','--noEmit')
  run('npm','run','lint')
 run('npm','test')
 run('python3','-m','unittest','discover','-s','deploy/k3s/tests','-v')
 run('npm','audit','--audit-level=high')
if stage == 'checks':
 checks()
 sys.exit(0)
# All SQL fixtures and cleanup use this attempt's disposable project.
project='portfolio-ci-'+uuid.uuid4().hex
os.environ['PORTFOLIO_CI_PROJECT']=project
compose=['docker','compose','-p',project,'-f','docker-compose.test.yml']
tls=tempfile.TemporaryDirectory(prefix='portfolio-ci-tls-')
os.environ['PORTFOLIO_CI_TLS_DIR']=tls.name
try:
 run('openssl','req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1,DNS:localhost','-keyout',tls.name+'/key.pem','-out',tls.name+'/cert.pem',stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
 pathlib.Path(tls.name+'/key.pem').chmod(0o600)
 if stage is None:
  install_dependencies()
  checks()

 def build_release(name, target):
  limits = ['--cpu-period=100000','--cpu-quota=300000','--memory=8g'] if branch=='dev' else []
  run('docker','build','--target',target,*limits,'--build-arg','APP_REVISION='+rev,
      '--build-arg','NEXT_PUBLIC_SITE_URL='+os.environ.get('NEXT_PUBLIC_SITE_URL','https://phao.dev'),
      '--build-arg','NEXT_PUBLIC_TURNSTILE_SITE_KEY='+os.environ.get('NEXT_PUBLIC_TURNSTILE_SITE_KEY',''),
      '-t','portfolio-'+name+':'+rev,'.')

 def browser():
  run('npx','playwright','install','--only-shell','chromium')
  run('npm','run','test:e2e')

 app_image = None
 try:
  run(*compose,'up','-d','--wait','db')
  run(*compose,'exec','-T','db','createdb','-U','xtomm','cms_test')
  cms_url='postgresql://xtomm:testpassword@127.0.0.1:18090/cms_test'
  cms_env={**os.environ,'DATABASE_URL':cms_url,'CMS_TEST_DATABASE_URL':cms_url}
  run('npx','prisma','migrate','deploy',env=cms_env)
  run('npm','run','test:cms',env=cms_env)
  run(*compose,'up','--build','-d','--wait')
  if branch=='dev':
   # Only the app can overlap Playwright. The large migration layer copy
   # competes with the browser's disposable Compose database commands.
   with ThreadPoolExecutor(max_workers=1) as pool:
    app_image = pool.submit(build_release, 'app', 'runner')
    browser()
  else:
   browser()
 except Exception:
  subprocess.run([*compose,'logs','--tail=80'])
  raise
 finally:
  run(*compose,'down','--volumes')
  remove_test_images(project)
 if app_image is None:
  build_release('app', 'runner')
 else:
  app_image.result()
 build_release('migrate', 'migrate')
 run('python3','deploy/k3s/package-local.py','app=portfolio-app:'+rev,'migrate=portfolio-migrate:'+rev)
 if stage is None and branch in ['main','dev']:run('python3','deploy/k3s/submit-local.py')
finally:
 # Preserve browser evidence on the artifact volume even when a test fails.
 try:
  checks=output/'checks'/(os.environ.get('GITHUB_RUN_ID','local')+'-'+os.environ.get('GITHUB_RUN_ATTEMPT','1'))
  for name in ['playwright-report','test-results','coverage-reports']:
   source=pathlib.Path(name)
   if source.is_dir():
    checks.mkdir(parents=True,exist_ok=True)
    shutil.copytree(source,checks/name,dirs_exist_ok=True)
  summary=os.environ.get('GITHUB_STEP_SUMMARY')
  if summary and checks.exists():
   with open(summary,'a') as report:report.write('\nBrowser reports retained on the VM: `'+str(checks)+'`\n')
 except Exception as error:
  print('Browser report retention failed:',error,flush=True)
 tls.cleanup()
