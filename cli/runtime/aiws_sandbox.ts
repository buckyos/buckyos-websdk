export type Scope = { writes: string[]; source?: string; jail?: string; project?: string }

const protect = `
root=$1
dir=$2
count=$3
shift 3
cd /
original=$PATH
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
for vault in "$HOME/.config/gh" "$HOME/.buckyos-aiws-storage" "$HOME/.buckyos-aiws-roots-v1"; do
  if [ -d "$vault" ]; then mount -t tmpfs -o ro,size=4k tmpfs "$vault"; fi
done
if [ -f "$HOME/.git-credentials" ]; then
  mount --bind /dev/null "$HOME/.git-credentials"
fi
if [ -d "$HOME/.buckyos-aiws" ]; then
  mount --bind "$HOME/.buckyos-aiws" "$HOME/.buckyos-aiws"
fi
mount --bind "$root" "$root"
while [ "$count" -gt 0 ]; do
  mount --bind "$1" "$1"
  if [ -f "$1/.git" ]; then
    mount --bind "$1/.git" "$1/.git"
    mount -o remount,bind,ro "$1/.git"
  fi
  shift
  count=$((count-1))
done
mount -o remount,bind,ro "$root"
if [ -d "$HOME/.buckyos-aiws" ]; then
  mount -o remount,bind,ro "$HOME/.buckyos-aiws"
fi
cd "$dir"
exec setpriv --nnp --bounding-set=-all --inh-caps=-all --ambient-caps=-all -- /usr/bin/env "PATH=$original" "$@"
`

const prepare = `
jail=$1
source=$2
project=$3
count=$4
shift 4
cd /
mount -t tmpfs -o size=64m tmpfs "$jail"
readonly_dir() {
  mkdir -p "$jail$2"
  mount --bind "$1" "$jail$2"
  mount -o remount,bind,ro "$jail$2"
}
for path in /usr /bin /lib /lib64 /sbin; do
  if [ -d "$path" ]; then readonly_dir "$path" "$path"; fi
done
mkdir -p "$jail/tmp" "$jail/dev"
for name in null zero urandom; do
  touch "$jail/dev/$name"
  mount --bind "/dev/$name" "$jail/dev/$name"
done
readonly_dir "$source" /source
if [ -n "$project" ]; then readonly_dir "$project" "$project"; fi
while [ "$count" -gt 0 ]; do
  mount --bind "$1" "$jail$1"
  mount --bind "$1/.git" "$jail$1/.git"
  mount -o remount,bind,ro "$jail$1/.git"
  shift
  count=$((count-1))
done
exec chroot "$jail" /usr/bin/setpriv --nnp --bounding-set=-all --inh-caps=-all --ambient-caps=-all -- /bin/sh -ec 'cd /source; exec ./.aiws/prepare "$@"' prepare "$@"
`

export function isolate(
  program: string,
  args: string[],
  cwd: string,
  scope: Scope,
  env: Record<string, string>,
) {
  if (Deno.build.os !== 'linux') {
    throw Error('此设备无法限制项目目录的写入范围，请使用支持用户和挂载命名空间的 Linux 设备。')
  }
  const { source, jail, project, writes } = scope
  const count = String(writes.length)
  const options = ['--mount', '--pid', '--fork', '--kill-child', '--mount-proc']
  if (source && jail) {
    return {
      program: '/usr/bin/unshare',
      args: [
        ...options,
        '--map-root-user',
        '--net',
        '--',
        '/bin/sh',
        '-eu',
        '-c',
        prepare,
        'prepare',
        jail,
        source,
        project || '',
        count,
        ...writes,
        ...args,
      ],
      env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: '/tmp', LANG: 'C.UTF-8' },
    }
  }
  return {
    program: '/usr/bin/unshare',
    args: [
      ...options,
      '--map-current-user',
      '--keep-caps',
      '--',
      '/bin/sh',
      '-eu',
      '-c',
      protect,
      'protect',
      Deno.cwd(),
      cwd,
      count,
      ...writes,
      program,
      ...args,
    ],
    env,
  }
}
