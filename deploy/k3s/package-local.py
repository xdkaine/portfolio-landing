"""Package tested images on NFS without a registry or GitHub artifact upload."""
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile


def add_bytes(tar, name, data):
    entry = tarfile.TarInfo(name)
    entry.size = len(data)
    tar.addfile(entry, io.BytesIO(data))


def blob_path(root, desc):
    digest = desc['digest']
    if not re.fullmatch(r'sha256:[a-f0-9]{64}', digest):
        raise ValueError('Invalid blob digest')
    path = root / digest[7:]
    if path.is_symlink() or not path.is_file() or path.stat().st_size != desc['size']:
        raise ValueError('Missing or incomplete blob')
    return path


def write_layout(root, image, config, archive):
    manifest = (root / 'manifest.json').read_bytes()
    doc = json.loads(manifest)
    if (doc['schemaVersion'] != 2
            or doc['mediaType'] != 'application/vnd.docker.distribution.manifest.v2+json'
            or doc['config']['digest'] != config or not doc['layers']):
        raise ValueError('Export changed the tested image')
    if any(layer['mediaType'] != 'application/vnd.docker.image.rootfs.diff.tar.gzip'
           for layer in doc['layers']):
        raise ValueError('Expected compressed Docker layers')

    # containerd accepts a Docker schema 2 manifest in an OCI image layout.
    # Keep its original config bytes and precompressed layers. The outer gzip
    # envelope remains compatible with the verified, private import stream.
    key = hashlib.sha256(manifest).hexdigest()
    index = {'schemaVersion': 2, 'manifests': [{
        'mediaType': doc['mediaType'], 'size': len(manifest), 'digest': 'sha256:' + key,
        'annotations': {'io.containerd.image.name': 'docker.io/library/' + image,
                        'org.opencontainers.image.ref.name': image.split(':')[1]},
    }]}
    with gzip.open(archive, 'xb', compresslevel=0) as out:
        with tarfile.open(fileobj=out, mode='w|', bufsize=1024 * 1024) as tar:
            add_bytes(tar, 'oci-layout', b'{"imageLayoutVersion":"1.0.0"}')
            add_bytes(tar, 'index.json', json.dumps(index).encode())
            add_bytes(tar, 'blobs/sha256/' + key, manifest)
            seen = set()
            for desc in [doc['config'], *doc['layers']]:
                path = blob_path(root, desc)
                if path.name in seen:
                    continue
                seen.add(path.name)
                with path.open('rb') as source:
                    entry = tarfile.TarInfo('blobs/sha256/' + path.name)
                    entry.size = desc['size']
                    tar.addfile(entry, source)
                    source.seek(0)
                    if hashlib.file_digest(source, 'sha256').hexdigest() != path.name:
                        raise ValueError('Exported blob digest mismatch')


def pack_dev(image, info, archive):
    # This is Podman's local directory transport. Never contact a registry.
    scratch = Path('/var/lib/k3s-ci-staging')
    tmp = scratch / 'tmp' / str(os.getuid())
    if (not scratch.is_mount() or tmp.resolve(strict=True) != tmp
            or tmp.stat().st_uid != os.getuid() or tmp.stat().st_mode & 0o077
            or tmp.stat().st_dev != scratch.stat().st_dev
            or shutil.disk_usage(tmp).free < 2 * info['Size'] + 2**30):
        raise RuntimeError('Insufficient private CI staging')
    with tempfile.TemporaryDirectory(dir=tmp, prefix='portfolio-') as work:
        root = Path(work) / 'image'
        subprocess.run(['docker', 'push', '--quiet', '--format=v2s2', '--compress',
                        '--compression-level=1', image, 'dir:' + str(root)], check=True)
        write_layout(root, image, info['Id'], archive)


def pack_standard(image, archive):
    with subprocess.Popen(['docker', 'save', image], stdout=subprocess.PIPE) as process:
        with gzip.open(archive, 'wb', compresslevel=1) as output:
            shutil.copyfileobj(process.stdout, output)
        if process.wait():
            raise RuntimeError('Image export failed')


def describe(folder, name, image, info):
    archive = folder / (name + '.tar.gz')
    with archive.open('rb') as f:
        digest = hashlib.file_digest(f, 'sha256').hexdigest()
    return {'image': image, 'config': info['Id'], 'sha256': digest,
            'size': archive.stat().st_size, 'unpacked': info['Size']}


def inspect(image):
    return json.loads(subprocess.check_output(['docker', 'image', 'inspect', image]))[0]


def main(specs):
    revision = os.environ['GITHUB_SHA']
    branch = os.environ['GITHUB_REF_NAME']
    release = Path('release')
    images = {}
    if branch == 'dev':
        expected = [name + '=portfolio-' + name + ':' + revision for name in ('app', 'migrate')]
        if not re.fullmatch('[0-9a-f]{40}', revision) or specs != expected:
            raise ValueError('Unexpected dev release')
        # Stay on the artifact filesystem. An incomplete export must not displace
        # either archive on a rerun. Publish the descriptor last.
        with tempfile.TemporaryDirectory(dir=release, prefix='.portfolio-') as work:
            folder = Path(work)
            for spec in specs:
                name, image = spec.split('=', 1)
                info = inspect(image)
                pack_dev(image, info, folder / (name + '.tar.gz'))
                images[name] = describe(folder, name, image, info)
            for info in images.values():
                if inspect(info['image'])['Id'] != info['config']:
                    raise RuntimeError('Tested image changed during export')
            (folder / 'release.json').write_text(json.dumps(
                {'revision': revision, 'branch': branch, 'images': images}, indent=2))
            for name in ('app.tar.gz', 'migrate.tar.gz', 'release.json'):
                (folder / name).replace(release / name)
    else:
        for spec in specs:
            name, image = spec.split('=', 1)
            pack_standard(image, release / (name + '.tar.gz'))
            images[name] = describe(release, name, image, inspect(image))
        (release / 'release.json').write_text(json.dumps(
            {'revision': revision, 'branch': branch, 'images': images}, indent=2))


if __name__ == '__main__':
    main(sys.argv[1:])
