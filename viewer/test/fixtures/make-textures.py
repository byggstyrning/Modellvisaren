# Writes test/fixtures/textures-ifc4.ifc: IFC4 (millimetres) with textures stored the standard way, for
# test/textures.test.mjs and the canary's textures-drawn. Run with ifcopenshell 0.8:
#   python -X utf8 test/fixtures/make-textures.py
#
#   "Arrow"   IfcCovering, placed at (5000, 2000, 0) and turned 30 degrees: a 2000 x 1000 face set in its XZ plane,
#             an IfcBlobTexture (PNG, quarters: lower left blue, lower right white, upper left red, upper right
#             green) repeated 2 x 1.
#   "Mixed"   IfcWall: a textured face set and a plain one (a box), in one body.
#   "Mapped"  IfcCovering whose body is an IfcMappedItem of a textured face set, mapped 1000 mm up.
#   "Missing" IfcCovering with an IfcImageTexture whose file is not there: the style's colour.
#   "Plain"   IfcSlab with no texture.
import os, struct, zlib, math
import ifcopenshell, ifcopenshell.api, ifcopenshell.util.unit

HERE = os.path.dirname(os.path.abspath(__file__))


def quarters_png(n=64):
    colours = {(0, 0): (0, 0, 255), (1, 0): (255, 255, 255), (0, 1): (255, 0, 0), (1, 1): (0, 160, 0)}
    rows = []
    for y in range(n):  # the first row is the TOP of the image (T = 1)
        up = 1 if y < n // 2 else 0
        row = bytearray([0])
        for x in range(n):
            row += bytes(colours[(1 if x >= n // 2 else 0, up)])
        rows.append(bytes(row))

    def chunk(t, d):
        return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', n, n, 8, 2, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(b''.join(rows), 9)) + chunk(b'IEND', b''))


def main():
    f = ifcopenshell.file(schema='IFC4')
    run = ifcopenshell.api.run
    project = run('root.create_entity', f, ifc_class='IfcProject', name='Textures')
    run('unit.assign_unit', f)  # millimetres
    ctx = run('context.add_context', f, context_type='Model')
    body = run('context.add_context', f, context_type='Model', context_identifier='Body', target_view='MODEL_VIEW', parent=ctx)
    site = run('root.create_entity', f, ifc_class='IfcSite', name='Site')
    storey = run('root.create_entity', f, ifc_class='IfcBuildingStorey', name='Plan 1')
    building = run('root.create_entity', f, ifc_class='IfcBuilding', name='Building')
    run('aggregate.assign_object', f, products=[site], relating_object=project)
    run('aggregate.assign_object', f, products=[building], relating_object=site)
    run('aggregate.assign_object', f, products=[storey], relating_object=building)

    png = quarters_png()
    blob = f.createIfcBlobTexture(True, True, 'DIFFUSE', None, None, 'PNG', ''.join(f'{b:08b}' for b in png))
    rendering = f.createIfcSurfaceStyleRendering(f.createIfcColourRgb(None, 0.2, 0.5, 0.9), 0.0, None, None, None, None, None, None, 'NOTDEFINED')
    style = f.createIfcSurfaceStyle('Quarters', 'BOTH', [rendering, f.createIfcSurfaceStyleWithTextures([blob])])

    def face_set(width, height, texture, repeat=(2.0, 1.0)):
        pts = f.createIfcCartesianPointList3D([(0., 0., 0.), (width, 0., 0.), (width, 0., height), (0., 0., height)])
        # Seen from -Y (the front): counter-clockwise there.
        faces = f.createIfcTriangulatedFaceSet(pts, None, False, [(1, 2, 3), (1, 3, 4)], None)
        uvs = f.createIfcTextureVertexList([(0., 0.), (repeat[0], 0.), (repeat[0], repeat[1]), (0., repeat[1])])
        f.createIfcIndexedTriangleTextureMap([texture], faces, uvs, [(1, 2, 3), (1, 3, 4)])
        return faces

    def product(cls, name, items, at=(0., 0., 0.), turn=0.0, kind='Tessellation'):
        p = run('root.create_entity', f, ifc_class=cls, name=name)
        run('spatial.assign_container', f, products=[p], relating_structure=storey)
        a = math.radians(turn)
        placement = f.createIfcLocalPlacement(None, f.createIfcAxis2Placement3D(
            f.createIfcCartesianPoint(at), f.createIfcDirection((0., 0., 1.)), f.createIfcDirection((math.cos(a), math.sin(a), 0.))))
        p.ObjectPlacement = placement
        rep = f.createIfcShapeRepresentation(body, 'Body', kind, items)
        p.Representation = f.createIfcProductDefinitionShape(None, None, [rep])
        return p

    arrow = face_set(2000., 1000., blob)
    f.createIfcStyledItem(arrow, [style], None)
    product('IfcCovering', 'Arrow', [arrow], at=(5000., 2000., 0.), turn=30.0)

    mixed = face_set(1000., 1000., blob, (1.0, 1.0))
    f.createIfcStyledItem(mixed, [style], None)
    # The plain item: a 1000 x 200 x 500 box on top, a face set with no texture.
    box = f.createIfcCartesianPointList3D([(x, y, z) for z in (1000., 1500.) for y in (0., 200.) for x in (0., 1000.)])
    solid = f.createIfcTriangulatedFaceSet(box, None, True, [
        (1, 3, 4), (1, 4, 2), (5, 6, 8), (5, 8, 7), (1, 2, 6), (1, 6, 5),
        (3, 7, 8), (3, 8, 4), (1, 5, 7), (1, 7, 3), (2, 4, 8), (2, 8, 6)], None)
    product('IfcWall', 'Mixed', [mixed, solid], at=(0., -3000., 0.))

    source = face_set(1000., 500., blob, (1.0, 0.5))
    f.createIfcStyledItem(source, [style], None)
    mapping = f.createIfcRepresentationMap(f.createIfcAxis2Placement3D(f.createIfcCartesianPoint((0., 0., 0.)), None, None),
                                           f.createIfcShapeRepresentation(body, 'Body', 'Tessellation', [source]))
    mapped = f.createIfcMappedItem(mapping, f.createIfcCartesianTransformationOperator3D(None, None, f.createIfcCartesianPoint((0., 0., 1000.)), None, None))
    product('IfcCovering', 'Mapped', [mapped], at=(3000., -3000., 0.), kind='MappedRepresentation')

    image = f.createIfcImageTexture(True, True, 'DIFFUSE', None, None, 'no-such-image.png')
    missing = face_set(1000., 1000., image, (1.0, 1.0))
    f.createIfcStyledItem(missing, [f.createIfcSurfaceStyle('Missing', 'BOTH', [rendering, f.createIfcSurfaceStyleWithTextures([image])])], None)
    product('IfcCovering', 'Missing', [missing], at=(0., 3000., 0.))

    plain_profile = f.createIfcRectangleProfileDef('AREA', None, None, 2000., 2000.)
    slab = f.createIfcExtrudedAreaSolid(plain_profile, None, f.createIfcDirection((0., 0., 1.)), 200.)
    s = product('IfcSlab', 'Plain', [slab], at=(-3000., 0., -200.))
    s.Representation.Representations[0].RepresentationType = 'SweptSolid'

    out = os.path.join(HERE, 'textures-ifc4.ifc')
    # The repository is LF; ifcopenshell writes CRLF on Windows.
    with open(out, 'w', encoding='utf-8', newline='\n') as h:
        h.write(f.to_string())
    with open(os.path.join(HERE, 'textures-quarters.png'), 'wb') as h:
        h.write(png)
    print(out)


main()
