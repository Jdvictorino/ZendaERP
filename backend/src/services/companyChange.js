export async function setChangeActor(tx, user, companyId = user.companyId) {
  const name = [user.firstName, user.lastName].filter(Boolean).join(' ');
  await tx.$queryRaw`SELECT set_config('zenda.change_company', ${companyId}, true),
    set_config('zenda.change_actor', ${user.id}, true),
    set_config('zenda.change_actor_name', ${name}, true)`;
}

export const auditedChange = (db, req, change) => db.$transaction(async (tx) => {
  await setChangeActor(tx, req.user, req.companyId);
  return change(tx);
});
