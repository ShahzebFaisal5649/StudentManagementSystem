// State shared by the signed-in screens.
export const ctx = { user: null, render: () => {} };
export const staff = () => ctx.user?.role === 'admin' || ctx.user?.role === 'registrar';
