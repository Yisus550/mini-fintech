// @ts-nocheck
import { Rol } from '../../packages/shared/index.ts'

export const authorizeRbac = (...allowedRoles: string[]) => async (req: any, res: any, next) => {
  try {
    const userRole = req.user?.rol
    if (!userRole) {
      return res.status(401).json({
        code: 'UNAUTHORIZED',
        message: 'Rol de usuario no identificado',
        trace_id: req.id,
      })
    }

    // Si no hay roles permitidos especificados, permitir cualquier usuario autenticado
    if (allowedRoles.length === 0) {
      return next()
    }

    // CHECK: USER solo puede acceder a sus propios recursos (IDOR prevention)
    // El filtrado real se hace en las queries de la BD, no solo en el middleware
    const userHasPermission = allowedRoles.some((role) => role === userRole)

    if (!userHasPermission) {
      return res.status(403).json({
        code: 'FORBIDDEN',
        message: 'Rol sin permiso para este recurso',
        trace_id: req.id,
      })
    }

    next()
  } catch (error) {
    next(error)
  }
}