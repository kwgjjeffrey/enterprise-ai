SELECT day, total FROM stats WHERE day >= date('now', '-29 days') ORDER BY day DESC LIMIT 30
