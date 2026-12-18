# Deployment comparison: local vs two cloud options

PayLink runs as 4 containers (`docker-compose.yml`): the NestJS API, PostgreSQL 17, RabbitMQ 3.13 and the mock billers. We compare our local deployment with two ways to run the same system on AWS (one provider, so the options compare fairly): **a virtual machine** running the same compose file, and **a managed container service** (ECS on Fargate) with a managed database (RDS for PostgreSQL) and a managed broker (Amazon MQ for RabbitMQ). Sizes are the smallest that fit a demo-scale PayLink.

| | **1. Local (our choice for Phase 2)** | **2. Virtual machine (EC2 + docker compose)** | **3. Managed containers (ECS Fargate + RDS + Amazon MQ)** |
|---|---|---|---|
| **What runs where** | All 4 containers on a team laptop, started by `docker compose up` | The same 4 containers on one `t3.medium` (2 vCPU, 4 GiB) in Frankfurt | API and mock billers as Fargate tasks (0.5 vCPU, 1 GB each); PostgreSQL on RDS `db.t4g.micro`; RabbitMQ on Amazon MQ `mq.t3.micro` |
| **Cost (approx., per month, on-demand)** | $0 extra (hardware we own) | About **$40**: instance about $35 ($0.048/h), plus a public IPv4 address (about $3.65) and a small disk | About **$75 or more**: Fargate tasks about $18 each, RDS about $14 (single zone; about $27 Multi-AZ), Amazon MQ about $20 to $25, plus a load balancer and data transfer |
| **Effort to deploy** | Lowest: already works, the CI smoke test runs the same compose file | Low: copy the compose file, add a `.env`, open port 3000 (or a reverse proxy with HTTPS) | Highest: task definitions, networking (VPC, security groups), secrets, a load balancer, and one container image per service in a registry (ECR) |
| **Scaling** | None: one laptop. A burst slows everything on it | Vertical only: a bigger instance means a restart; everything shares one machine's CPU and disk | API scales out by adding tasks behind the load balancer; the database and broker scale separately (bigger RDS instance, read replicas). The limit becomes the database, as NFR-2 predicts (ADR 0001) |
| **Availability** | Down whenever the laptop sleeps, moves or loses power | One instance in one zone: an instance or zone failure takes all of PayLink down | Tasks are restarted automatically and can run in two zones; RDS Multi-AZ fails over to a standby. The single-instance `mq.t3.micro` broker is still one point of failure |
| **Data safety (money)** | Highest risk: the ledger lives in a Docker volume on one laptop, no backups | We must script and test our own PostgreSQL backups (for example `pg_dump` to S3) | Automated RDS backups and point-in-time restore, without our own scripts |
| **Security risk** | Not reachable from the internet (safe for a demo, useless for customers) | We patch the OS, Docker and every image ourselves; the database and broker ports must stay closed to the internet | AWS patches the database and broker engines; secrets in AWS Secrets Manager; still our job to configure networks and access correctly |
| **Biggest risk** | Losing the laptop or its disk loses all data | A missed OS patch or a failed disk with no tested backup | Cost and complexity: easy to misconfigure networking, and a highly available Amazon MQ cluster costs far more than the micro broker (one source estimates around $700 per month) |

## Recommendation

- **For the course and the demo: local** (option 1). It costs nothing, the CI pipeline already proves the same compose file starts, and there are no real customers or money.
- **For a first real launch: option 3**, the managed services. PayLink holds customers' money, so the deciding factor is data safety: automated backups, point-in-time restore and a Multi-AZ database (ADR 0003 puts all money in one PostgreSQL database). Those are hard to get right ourselves on a VM.
- **Option 2 is a reasonable cheap first step** (about half the price) if the team accepts writing and testing its own backups and patching, but it keeps every single point of failure of the local setup in one cloud machine.
- **What would change the answer:** real traffic near NFR-2 (100 payments per second) makes option 3's separate scaling worth its cost; a very small budget makes option 2 the only choice.

## Prices: source and date

Approximate on-demand list prices, checked on **2026-12-18**, from third-party price trackers (not AWS's own tables), Frankfurt (`eu-central-1`) unless noted. Confirm in the AWS Pricing Calculator before any real budget.

- EC2 `t3.medium`: $0.048 per hour ([DoIT](https://www.doit.com/compute/spot/eu-central-1/t3.medium), [aws-pricing.com](https://aws-pricing.com/t3.medium.html)).
- Fargate Linux/x86: about $0.04048 per vCPU-hour and $0.004445 per GB-hour ([Vantage](https://www.vantage.sh/blog/fargate-pricing)); the source does not name the region, and Frankfurt may be slightly higher. Official table: [AWS Fargate pricing](https://aws.amazon.com/fargate/pricing/).
- RDS PostgreSQL `db.t4g.micro`: $0.019 per hour single zone, $0.037 Multi-AZ ([Spare Cores](https://sparecores.com/database/aws/db.t4g.micro), [Bytebase](https://www.bytebase.com/dbcost/rds/instance/db.t4g.micro/)).
- Amazon MQ `mq.t3.micro` single instance: about $0.027 to $0.034 per hour (sources disagree; [Cloudburn](https://cloudburn.io/blog/amazon-mq-pricing), [DEV Community](https://dev.to/cloudwiseteam/amazon-mq-pricing-whats-really-on-your-bill-48j0)); public IPv4 address $0.005 per hour. Official page: [Amazon MQ pricing](https://aws.amazon.com/amazon-mq/pricing/).
- Monthly figures use 730 hours.
