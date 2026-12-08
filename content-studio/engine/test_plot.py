import json
import unittest
from pathlib import Path

from build import check
from plot import compile_plot


class PlotTests(unittest.TestCase):
    def test_storyboard_rejects_non_math_python_syntax(self):
        for expression in ('sum([1, 2])', 'np.pi.real', 'x[0]', 'sin(x=1)', 'True', ''):
            with self.subTest(expression=expression), self.assertRaisesRegex(SystemExit, 'сцена 0, шаг 0'):
                check({'scenes': [{'type': 'graph', 'beats': [{'plot': expression}]}]})

    def test_all_committed_plots_can_be_compiled_and_evaluated(self):
        expected = {'2*x': 4, '5 + 4*x': 13, '5 + 2*x': 9, '4 + 0*x': 4}
        for path in Path(__file__).with_name('lessons').glob('*.json'):
            storyboard = json.loads(path.read_text())
            check(storyboard)
            for scene in storyboard['scenes']:
                for beat in scene.get('beats', []):
                    if 'plot' in beat:
                        expression = beat['plot']
                        with self.subTest(expression=expression):
                            result = compile_plot(expression)(2)
                            if expression in expected:
                                self.assertEqual(result, expected[expression])

    def test_arithmetic_and_allowlisted_functions_compose(self):
        f = compile_plot('np.sin(pi/2) + sqrt(abs(-x)) + log(exp(2)) - (x/2)**2')
        self.assertAlmostEqual(f(4), 1)


if __name__ == '__main__':
    unittest.main()
