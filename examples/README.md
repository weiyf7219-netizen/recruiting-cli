# examples —— 最小工作区骨架

`invite-batch` 和 `noreply-triage` 需要招聘工作区的两个东西：

1. 一本台账：`02-sourcing/candidates-ledger.csv`（12 列表头）
2. 两个目录：`runtime/tmp/`、`runtime/automation/`

这里给的是**空骨架**，不含任何候选人数据。

## 用法

```bash
# 1. 建目录
mkdir -p <你的工作区>/02-sourcing <你的工作区>/runtime/tmp <你的工作区>/runtime/automation

# 2. 拷表头
cp CLI/examples/candidates-ledger.csv <你的工作区>/02-sourcing/candidates-ledger.csv

# 3. 指向它
export RECRUIT_WORKSPACE="<你的工作区>"

# 4. 自检
node CLI/job51/bin/job51.mjs doctor
```

## 表头说明

```
序号,姓名,应聘岗位,现职/背景,评级,状态,来源轮次,简历路径,备注,平台,平台ID,原台账
```

- 12 列，顺序不能变（`noreply-triage` 按列号读）
- 第 10 列 `平台` 必须能匹配 `前程` / `51job`（大小写不敏感）
- 其余列留空即可，工具不会因为空行报错
