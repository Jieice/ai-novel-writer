"""兼容旧版命令行。"""
from review import cli

if __name__ == '__main__':
    raise SystemExit(cli())
