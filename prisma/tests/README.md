# Tests d'isolation

`rls-isolation.test.sql` vérifie les politiques Row Level Security contre une
vraie base PostgreSQL, avec un rôle non superutilisateur (un superutilisateur
contourne RLS et rendrait le test faussement vert).

```bash
createdb rezar_test
npx prisma migrate deploy           # DATABASE_URL pointant sur rezar_test
psql "$DATABASE_URL" -f prisma/tests/rls-isolation.test.sql
```

Résultats attendus :

| # | Scénario | Attendu |
|---|----------|---------|
| 1 | Aucun contexte de session | 0 ligne visible |
| 2 | Session agence A | 2 appels, 2 commerces, 1 agence |
| 3 | Session commerce A1 | 1 appel, 1 commerce, 0 abonnement |
| 4 | Lecture d'un appel de l'agence B par son UUID exact | 0 ligne |
| 5 | Écriture d'un appel dans l'agence B | `ERROR: new row violates row-level security policy` |
